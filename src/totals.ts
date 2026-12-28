/**
 * How often something happened each day, so the owner can see trouble without
 * reading logs. A total never says who, where or on which question.
 */
import { randomBytes } from "node:crypto";
import type { Outcome, PracticeApi } from "./api/client";
import type { Continuation, Problem } from "./api/contract";

export type Total =
  /** Minutes connected to Discord. */
  | "online_minutes"
  /** Clicks and commands that needed the practice service. The rest are among these. */
  | "replies"
  | "slow_replies"
  /** They read "couldn't", or got nothing. */
  | "failed_replies"
  | "missing_permission"
  | "post_failed"
  /** Discord asked the bot to slow down. */
  | "discord_waits"
  | "daily_limit"
  | "no_stock"
  | "no_match"
  | "paused"
  | "not_set_up"
  | "host_only"
  | "too_fast"
  | "withdrawn"
  | "expired_card"
  | "link_after_retry"
  /**
   * The service's own link, sent with a refusal. The bot's brillprep.com button
   * isn't counted: every other `daily_limit` shows it.
   */
  | "link_at_limit"
  | "link_no_stock";

/** The release target for an answer is two seconds. */
export const SLOW_MS = 2_000;

const REFUSALS: Record<Problem["reason"], Total> = {
  FAILED: "failed_replies",
  UNAVAILABLE: "failed_replies",
  DAILY_LIMIT: "daily_limit",
  PAUSED: "paused",
  SCOPE_NOT_ALLOWED: "not_set_up",
  HOST_ONLY: "host_only",
  MANAGER_ONLY: "host_only",
  TOO_FAST: "too_fast",
  ITEM_WITHDRAWN: "withdrawn",
  CARD_CLOSED: "expired_card",
  CARD_NOT_FOUND: "expired_card",
  CARD_NOT_OPEN: "expired_card",
  NOT_ANSWERED: "expired_card",
  NOT_YOUR_CARD: "expired_card",
};

export type DayTotals = { date: string; counts: Partial<Record<Total, number>> };

/** The service takes this many days at once, which covers a long outage. */
const DAYS_KEPT = 7;

export function createTally({ now = () => Date.now() }: { now?: () => number } = {}) {
  /** Totals only grow while the bot runs, so sending one again changes nothing. */
  const run = randomBytes(8).toString("hex");
  const days = new Map<string, DayTotals["counts"]>();
  const today = () => new Date(now()).toISOString().slice(0, 10);

  return {
    run,
    now,
    add(total: Total): void {
      const date = today();
      const counts = days.get(date) ?? {};
      counts[total] = (counts[total] ?? 0) + 1;
      days.set(date, counts);
      while (days.size > DAYS_KEPT) days.delete(days.keys().next().value!);
    },
    /** Sends everything counted so far. A finished day is dropped once it arrives. */
    async send(api: Pick<PracticeApi, "totals">): Promise<void> {
      if (days.size === 0) return;
      const date = today();
      const sent = [...days].map(([day, counts]) => ({ date: day, counts: { ...counts } }));
      const outcome = await api.totals(run, sent);
      if (!outcome.ok) return;
      for (const day of sent) if (day.date < date) days.delete(day.date);
    },
  };
}
export type Tally = ReturnType<typeof createTally>;

/** Sends the totals every minute. `stop` sends them one last time. */
export function sendEveryMinute(
  tally: Tally,
  deps: { api: Pick<PracticeApi, "totals">; isOnline: () => boolean },
): { stop: () => Promise<void> } {
  let sending = Promise.resolve();
  const send = () => (sending = sending.then(() => tally.send(deps.api)));
  const timer = setInterval(() => {
    if (deps.isOnline()) tally.add("online_minutes");
    void send();
  }, 60_000);
  return {
    stop: () => {
      clearInterval(timer);
      return send();
    },
  };
}

type Extras = {
  card?: unknown;
  continuation?: Continuation;
  result?: { actions: string[]; continuation?: Continuation };
};

/** The same service, noting what each reply will tell the person. */
export function watched(api: PracticeApi, note: (total: Total) => void): PracticeApi {
  const watch =
    <A extends unknown[], T extends object>(
      call: (...args: A) => Promise<Outcome<T>>,
      whenEmpty?: (...args: A) => Total,
    ) =>
    async (...args: A): Promise<Outcome<T>> => {
      note("replies");
      const outcome = await call(...args);
      if (!outcome.ok) {
        const { reason, continuation } = outcome.problem;
        note(REFUSALS[reason]);
        if (continuation) note("link_at_limit");
        return outcome;
      }
      const { card, continuation, result } = outcome.data as Extras;
      if (card === null && whenEmpty) note(whenEmpty(...args));
      if (card === null && continuation) note("link_no_stock");
      if (result?.continuation && result.actions.includes("web")) note("link_after_retry");
      return outcome;
    };
  return {
    ...api,
    privateCard: watch(api.privateCard, () => "no_stock"),
    previewCard: watch(api.previewCard, () => "no_stock"),
    openCard: watch(api.openCard),
    // Not attachMessage: the question is up by then, and the host reads "Posted".
    closeCard: watch(api.closeCard),
    answer: watch(api.answer),
    result: watch(api.result),
    report: watch(api.report),
    next: watch(api.next, (_who, { intent }) => (intent === "practice" ? "no_stock" : "no_match")),
    me: watch(api.me),
    forget: watch(api.forget),
    setDailyLimit: watch(api.setDailyLimit),
    // Practice goes on without a glance, so one that fails isn't a failure.
    glance: (who) => {
      note("replies");
      return api.glance(who);
    },
  };
}
