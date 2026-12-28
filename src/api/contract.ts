/** What the BrillPrep practice API sends, checked before anything is shown. */
import { z } from "zod";

export const LETTERS = ["A", "B", "C", "D"] as const;
export type Letter = (typeof LETTERS)[number];

export const REPORT_TYPES = [
  "INCORRECT_ANSWER",
  "DIAGRAM_UNCLEAR_OR_MISSING",
  "TYPO_OR_FORMATTING",
  "AMBIGUOUS_QUESTION",
  "SYLLABUS_MISMATCH",
  "OTHER",
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

const letter = z.enum(LETTERS);
const ref = z.string().regex(/^[A-Za-z0-9]{22}$/);
const time = z.iso.datetime();

/** A picture must load over https and have words that stand in for it. */
const line = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string().min(1) }),
  z.object({
    type: z.literal("image"),
    url: z.string().startsWith("https://"),
    alt: z.string().min(1).max(1024),
  }),
]);
export type Line = z.infer<typeof line>;

const choice = <L extends Letter>(value: L) =>
  z.object({ letter: z.literal(value), text: z.string().min(1) });

const card = z.object({
  ref,
  kind: z.enum(["shared", "private"]),
  state: z.enum(["preview", "open", "closed"]),
  label: z.string(),
  source: z.string(),
  stem: z.array(line).min(1),
  choices: z.tuple([choice("A"), choice("B"), choice("C"), choice("D")]),
  resumed: z.boolean().optional(),
});
export type Card = z.infer<typeof card>;

const allowance = z.object({ limit: z.number(), remaining: z.number(), resetsAt: time });
export type Allowance = z.infer<typeof allowance>;

/** An extra that can't be read is left out. It never costs a student their result. */
const extra = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);

/** Written to follow "your" or "a fresh", such as "motion". */
const topic = z.string().min(1).max(60);

const bookedCheck = z.object({ topic, from: time });
export type BookedCheck = z.infer<typeof bookedCheck>;

const dueCheck = z.object({ topic, metAt: time });
export type DueCheck = z.infer<typeof dueCheck>;

const continuation = z.object({
  label: z.string().min(1).max(80),
  url: z.url({ protocol: /^https$/ }).max(512),
});
export type Continuation = z.infer<typeof continuation>;

const result = z.object({
  cardRef: ref,
  correct: z.boolean(),
  selected: letter,
  answer: letter,
  answerText: z.string().min(1),
  firstAnswer: z.boolean(),
  answeredAt: time,
  note: z.array(line).nullable(),
  summary: z.array(line).min(1),
  examTip: z.array(line).nullable(),
  // Any action this version doesn't know is ignored when the result is drawn.
  actions: z.array(z.string()),
  allowance: allowance.extend({ counted: z.boolean() }).optional(),
  /** They said it was a guess. */
  guessed: extra(z.literal(true)),
  /** They missed this idea before, then got it right here. */
  comparison: extra(z.object({ missedAt: time })),
  /** The check this lesson has booked, whether or not it is ready yet. */
  bookedCheck: extra(bookedCheck),
  /** Sent with the `check` action. */
  dueCheck: extra(dueCheck),
  /** Sent with the `web` action. */
  continuation: extra(continuation),
});
export type Result = z.infer<typeof result>;

export const cardData = z.object({ card: card.nullable(), continuation: extra(continuation) });
export const cardStateData = z.object({
  card: card.nullable(),
  state: z.enum(["preview", "open", "closed"]),
});
export const resultData = z.object({ result });
export const reportData = z.object({ received: z.literal(true) });
export const nextData = z.object({
  card: card.nullable(),
  bookedCheck: extra(bookedCheck),
  continuation: extra(continuation),
});

const recentResult = z.object({
  cardRef: ref,
  answeredAt: time,
  withdrawn: z.boolean(),
  // Left out once a question is withdrawn.
  label: z.string().optional(),
  correct: z.boolean().optional(),
  guessed: extra(z.literal(true)),
});
export type RecentResult = z.infer<typeof recentResult>;

export const meData = z.object({
  allowance,
  openCard: z.object({ ref }).nullable(),
  recent: z.array(recentResult),
  dueCheck: extra(dueCheck),
});
export type Me = z.infer<typeof meData>;

/** What this server's daily limit is now, and what it was before. */
export const settingsData = z.object({ dailyLimit: z.number(), previousDailyLimit: z.number() });

export const forgetData = z.object({ forgotten: z.literal(true) });
export const totalsData = z.object({ received: z.literal(true) });

export const KNOWN_REASONS = [
  "SCOPE_NOT_ALLOWED",
  "HOST_ONLY",
  "MANAGER_ONLY",
  "NOT_YOUR_CARD",
  "DAILY_LIMIT",
  "CARD_NOT_FOUND",
  "NOT_ANSWERED",
  "CARD_NOT_OPEN",
  "CARD_CLOSED",
  "ITEM_WITHDRAWN",
  "PAUSED",
  "TOO_FAST",
] as const;

export const errorBody = z.object({
  error: z.object({
    code: z.string(),
    details: z
      .object({
        reason: z.string().optional(),
        limit: z.number().optional(),
        resetsAt: time.optional(),
        retryAfterSeconds: z.number().optional(),
        continuation: extra(continuation),
      })
      .optional(),
    requestId: z.string().optional(),
  }),
});

/**
 * Why a call didn't work. `FAILED` may be sent again: a timeout, a server error
 * or a reply that isn't in the agreed shape. `UNAVAILABLE` won't get better by
 * trying again.
 */
export type Problem = {
  reason: (typeof KNOWN_REASONS)[number] | "UNAVAILABLE" | "FAILED";
  limit?: number;
  resetsAt?: string;
  continuation?: Continuation;
  /** With `FAILED`: nothing answers at that address, as in an older service. */
  missing?: true;
};
