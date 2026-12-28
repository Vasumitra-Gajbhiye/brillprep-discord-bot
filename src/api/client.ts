import { setTimeout as sleep } from "node:timers/promises";
import type { z } from "zod";
import { describeError, type Log } from "../log";
import type { DayTotals } from "../totals";
import {
  cardData,
  cardStateData,
  errorBody,
  forgetData,
  KNOWN_REASONS,
  meData,
  nextData,
  reportData,
  resultData,
  settingsData,
  totalsData,
  type Letter,
  type Problem,
  type ReportType,
} from "./contract";

export type Outcome<T> = { ok: true; data: T } | { ok: false; problem: Problem };

/** Copied from the interaction itself, never from a button ID. */
export type Student = {
  interactionId: string;
  actor: { discordUserId: string };
  scope: { guildId: string; channelId: string };
};
export type Host = Student & {
  actor: { discordUserId: string; roleIds: string[]; canManageGuild: boolean };
};

/** What a student asked for. Only the service knows whether it is free. */
export type NextRequest =
  | { intent: "retry"; cardRef: string; guessed?: true }
  | { intent: "check" }
  | { intent: "practice" };

const TIMEOUT_MS = 5_000;
const RETRY_DELAYS_MS = [250, 1_000];
const MAX_RATE_WAIT_SECONDS = 10;

type Options = {
  apiUrl: string;
  serviceKey: string;
  log: Log;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<unknown>;
};

export function createPracticeApi(options: Options) {
  const { apiUrl, serviceKey, log, fetch: send = fetch, sleep: wait = sleep } = options;

  /** One request. `retryAfter` is set only when the service asked us to slow down. */
  async function attempt<T>(
    path: string,
    schema: z.ZodType<T>,
    body: object,
  ): Promise<{ outcome: Outcome<T>; retryAfter?: number }> {
    const failed = { outcome: { ok: false, problem: { reason: "FAILED" } } } as const;
    const missing = {
      outcome: { ok: false, problem: { reason: "FAILED", missing: true } },
    } as const;
    let response: Response;
    let json: unknown;
    try {
      response = await send(`${apiUrl}/api/discord/v1${path}`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${serviceKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      // Without this operation the website sends a page, not JSON.
      json = await response.json().catch((error: unknown) => {
        if (response.status === 404) return null;
        throw error;
      });
    } catch (error) {
      log.warn("api_no_reply", { path, ...describeError(error) });
      return failed;
    }

    if (response.ok) {
      const parsed = schema.safeParse((json as { data?: unknown } | null)?.data);
      if (parsed.success) return { outcome: { ok: true, data: parsed.data } };
      log.warn("api_unexpected_shape", { path, status: response.status });
      return failed;
    }

    const parsed = errorBody.safeParse(json);
    if (!parsed.success || response.status >= 500) {
      log.warn("api_failed", { path, status: response.status });
      return response.status === 404 ? missing : failed;
    }
    const { code, details, requestId } = parsed.data.error;
    const reason = KNOWN_REASONS.find((known) => known === details?.reason);
    if (!reason) {
      // A wrong key or a request the service can't read. Someone has to fix it.
      log.error("api_refused", { path, status: response.status, code, requestId });
      return { outcome: { ok: false, problem: { reason: "UNAVAILABLE" } } };
    }
    return {
      outcome: {
        ok: false,
        problem: {
          reason,
          limit: details?.limit,
          resetsAt: details?.resetsAt,
          continuation: details?.continuation,
        },
      },
      retryAfter: reason === "TOO_FAST" ? (details?.retryAfterSeconds ?? 1) : undefined,
    };
  }

  /** Every retry sends the same body, so the service sees the same interaction. */
  async function call<T>(path: string, schema: z.ZodType<T>, body: object): Promise<Outcome<T>> {
    let waitedForRate = false;
    for (let retries = 0; ; ) {
      const { outcome, retryAfter } = await attempt(path, schema, body);
      if (outcome.ok) return outcome;
      if (retryAfter !== undefined && !waitedForRate) {
        waitedForRate = true;
        await wait(Math.min(retryAfter, MAX_RATE_WAIT_SECONDS) * 1_000);
        continue;
      }
      const delay = RETRY_DELAYS_MS[retries];
      if (outcome.problem.reason !== "FAILED" || delay === undefined) return outcome;
      retries += 1;
      await wait(delay);
    }
  }

  return {
    privateCard: (who: Student) => call("/cards", cardData, { ...who, mode: "private" }),
    previewCard: (who: Host) => call("/cards", cardData, { ...who, mode: "shared" }),
    openCard: (who: Host, cardRef: string) =>
      call("/cards/state", cardStateData, { ...who, cardRef, action: "open" }),
    attachMessage: (who: Host, cardRef: string, messageId: string) =>
      call("/cards/state", cardStateData, { ...who, cardRef, action: "attach", messageId }),
    closeCard: (who: Host, cardRef: string) =>
      call("/cards/state", cardStateData, { ...who, cardRef, action: "close" }),
    answer: (who: Student, cardRef: string, selected: Letter) =>
      call("/answers", resultData, { ...who, cardRef, selected }),
    result: (who: Student, cardRef: string) => call("/results", resultData, { ...who, cardRef }),
    report: (who: Student, cardRef: string, type: ReportType) =>
      call("/reports", reportData, { ...who, cardRef, type }),
    next: (who: Student, request: NextRequest) => call("/next", nextData, { ...who, ...request }),
    me: (who: Student) => call("/me", meData, who),
    /** One try, for when the student is waiting for something else. */
    glance: async (who: Student) => (await attempt("/me", meData, who)).outcome,
    forget: (who: Student) => call("/forget", forgetData, who),
    setDailyLimit: (who: Host, dailyLimit: number) =>
      call("/settings", settingsData, { ...who, dailyLimit }),
    /** One try. The next minute's totals include these. */
    totals: async (run: string, days: DayTotals[]) =>
      (await attempt("/totals", totalsData, { run, days })).outcome,
  };
}

export type PracticeApi = ReturnType<typeof createPracticeApi>;
