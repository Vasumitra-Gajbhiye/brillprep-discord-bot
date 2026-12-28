/** Answers the bot the way the contract says, using the synthetic fixtures. */
import fixture from "../fixtures/contract-v1.json";
import phase4 from "../fixtures/phase-4-examples.json";
import phase5 from "../fixtures/phase-5-examples.json";
import settings from "../fixtures/settings-examples.json";

type Json = Record<string, unknown>;
type Request = {
  interactionId: string;
  actor: { discordUserId: string; roleIds?: string[]; canManageGuild?: boolean };
  scope: { guildId: string; channelId: string };
  mode?: "shared" | "private";
  cardRef?: string;
  action?: "open" | "attach" | "close";
  messageId?: string;
  selected?: string;
  type?: string;
  intent?: "retry" | "check" | "practice";
  guessed?: true;
  dailyLimit?: number;
};
export type ServiceCall = { path: string; body: Request; headers: Headers };
type Reply = { status: number; body: unknown };

export const { responses, requests } = fixture;
export const errors = { ...fixture.errors, ...settings.errors };
export const limitChange = { ...settings.requests, ...settings.responses };
export const LEAD = responses.sharedPreview.data.card;
export const GRAPH = responses.retryCard.data.card;
export const CABLE_CAR = responses.checkCard.data.card;

/** What the service sends since `/me`, `/forget` and `/next` were added. */
export const progress = phase4.responses;
export const lesson = phase5.responses;
export const lessonRequests = { ...phase4.requests, ...phase5.requests };
export const RETRY = lesson.retryCard.data.card;

/** Written for these tests. The fixture has a graph card but no result for it. */
export const GRAPH_RESULT = {
  ...responses.wrongWithNote.data.result,
  cardRef: GRAPH.ref,
  selected: "C",
  answer: "D",
  answerText: "42 m",
  note: [
    {
      type: "text",
      text: "30 m is ½ × 10 × 6.0. That needs a line starting at zero, but the van starts at 4 m s⁻¹.",
    },
  ],
  summary: [
    { type: "text", text: "Distance is the area under the line." },
    { type: "text", text: "Average speed = (4 + 10) ÷ 2 = 7 m s⁻¹." },
    { type: "text", text: "Distance = 7 × 6.0 = 42 m." },
  ],
  examTip: [{ type: "text", text: "Check where the line starts before using a triangle." }],
};

/**
 * The service sends a no-break space between a value and its unit, and inside
 * the unit. The fixture is written with ordinary ones.
 */
const onTheWire = (body: unknown): unknown =>
  JSON.parse(
    JSON.stringify(body).replace(/(?<=\d) (?:m s⁻¹|m|s)(?!\p{L})/gu, (unit) =>
      unit.replaceAll(" ", "\u00a0"),
    ),
  );

const NO_MATCH = { card: null, stock: "empty" };

export type ErrorName = keyof typeof errors;
export type Fault = ErrorName | "timeout" | "html" | "wrongShape" | "serverError" | Reply;

export class FakeService {
  readonly calls: ServiceCall[] = [];
  /** Used once each, before the normal answer. */
  readonly faults: Fault[] = [];
  /** Picks a fault by what was asked. */
  faultFor: (path: string, body: Request) => Fault | undefined = () => undefined;
  /** Used every time until cleared. */
  outage: Fault | null = null;
  privateStock: (Json | null)[] = [GRAPH];
  sharedStock: (Json | null)[] = [LEAD];
  /** Lets a test hold every reply until it calls `release`. */
  private gate: Promise<void> | null = null;
  private open = () => {};
  readonly state = new Map<string, "preview" | "open" | "closed">();
  withdrawn = false;
  /** What `/me` says. */
  me: Json = progress.meNewStudent.data;
  /** What `/next` gives for a retry or a check. */
  matched: { retry: Json; check: Json } = { retry: lesson.retryCard.data, check: NO_MATCH };
  /** The servers that have set their own daily limit. The rest have 3. */
  readonly limits = new Map<string, number>();
  /** Results for a card, in place of the ones below. */
  readonly results = new Map<string, Json>();
  private readonly answers = new Map<string, string>();
  private readonly waits: number[] = [];

  hold(): void {
    this.gate = new Promise((resolve) => (this.open = resolve));
  }
  release(): void {
    this.open();
    this.gate = null;
  }

  readonly sleep = (ms: number) => {
    this.waits.push(ms);
    return Promise.resolve();
  };
  get waited(): number[] {
    return this.waits;
  }

  callsTo(path: string): Request[] {
    return this.calls.filter((call) => call.path === path).map(({ body }) => body);
  }

  readonly fetch = async (url: string | URL | globalThis.Request, init?: RequestInit) => {
    const path = new URL(url as string).pathname.replace("/api/discord/v1", "");
    const body = JSON.parse(init!.body as string) as Request;
    this.calls.push({ path, body, headers: new Headers(init!.headers) });
    if (this.gate) await this.gate;
    const fault = this.faults.shift() ?? this.faultFor(path, body) ?? this.outage;
    if (fault) return this.fault(fault);
    const reply = this.reply(path, body);
    return Response.json(onTheWire(reply.body), { status: reply.status });
  };

  private fault(fault: Fault): Response {
    if (fault === "timeout") throw new DOMException("Timed out", "TimeoutError");
    if (fault === "html") return new Response("<html>Bad gateway</html>", { status: 502 });
    if (fault === "wrongShape") return Response.json({ data: { surprise: true } });
    if (fault === "serverError") {
      return Response.json({ error: { code: "INTERNAL_ERROR", message: "x" } }, { status: 500 });
    }
    const { status, body } = typeof fault === "string" ? errors[fault] : fault;
    return Response.json(body, { status });
  }

  /** The day totals sent so far, as the service keeps them: the highest of each. */
  readonly totals = new Map<string, number>();

  private reply(path: string, body: Request): Reply {
    if (path === "/totals") {
      const { run, days } = body as unknown as {
        run: string;
        days: { date: string; counts: Record<string, number> }[];
      };
      for (const { date, counts } of days) {
        for (const [total, count] of Object.entries(counts)) {
          const key = `${run} ${date} ${total}`;
          this.totals.set(key, Math.max(this.totals.get(key) ?? 0, count));
        }
      }
      return { status: 200, body: { data: { received: true } } };
    }
    const id = /^\d{17,20}$/;
    const ids = [
      body.interactionId,
      body.actor.discordUserId,
      body.scope.guildId,
      body.scope.channelId,
    ];
    if (!ids.every((value) => id.test(value)))
      return { status: 422, body: { error: { code: "VALIDATION_ERROR" } } };
    const ok = (data: unknown): Reply => ({ status: 200, body: { data } });
    const ref = body.cardRef ?? "";

    if (path === "/settings") {
      const { dailyLimit = 0 } = body;
      if (!Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 50)
        return { status: 422, body: { error: { code: "VALIDATION_ERROR" } } };
      if (!body.actor.canManageGuild) return errors.managerOnly;
      const previousDailyLimit = this.limits.get(body.scope.guildId) ?? 3;
      this.limits.set(body.scope.guildId, dailyLimit);
      return ok({ dailyLimit, previousDailyLimit });
    }
    if (path === "/me") return ok(this.me);
    if (path === "/forget") return ok(progress.forgotten.data);
    if (path === "/next" && body.intent !== "practice") {
      const reply = this.matched[body.intent!];
      const card = reply.card as Json | null;
      if (card) this.state.set(card.ref as string, "open");
      return ok(reply);
    }
    if (path === "/cards" || path === "/next") {
      const stock = body.mode === "shared" ? this.sharedStock : this.privateStock;
      // Move on through the stock, and stay on the last one.
      const card = stock.length > 1 ? stock.shift()! : stock[0]!;
      if (card) this.state.set(card.ref as string, body.mode === "shared" ? "preview" : "open");
      return ok({ card, stock: card ? "available" : "empty" });
    }
    if (path === "/reports") return ok(responses.reportReceived.data);
    if (this.withdrawn && body.action !== "close") return errors.itemWithdrawn;

    if (path === "/cards/state") {
      if (body.action !== "attach") this.state.set(ref, body.action === "open" ? "open" : "closed");
      const state = this.state.get(ref)!;
      const card = [LEAD, CABLE_CAR].find((item) => item.ref === ref)!;
      return ok(
        this.withdrawn
          ? responses.closedWithdrawn.data
          : { card: { ...card, kind: "shared", state }, stock: "available", state },
      );
    }

    const key = `${body.actor.discordUserId} ${ref}`;
    const first = !this.answers.has(key);
    if (path === "/results" && first) return errors.notAnswered;
    if (first && this.state.get(ref) === "closed") return errors.cardClosed;
    if (first) this.answers.set(key, body.selected!);
    return ok({ result: { ...this.result(ref, this.answers.get(key)!), firstAnswer: first } });
  }

  private result(ref: string, selected: string): Json {
    const special = this.results.get(ref);
    if (special) return special;
    if (ref === GRAPH.ref) {
      const correct = selected === GRAPH_RESULT.answer;
      const note = selected === "C" ? GRAPH_RESULT.note : null;
      return { ...GRAPH_RESULT, selected, correct, note };
    }
    if (selected === "C") return responses.correct.data.result;
    if (selected === "B") return responses.wrongWithNote.data.result;
    return { ...responses.wrongMissingNote.data.result, selected };
  }
}
