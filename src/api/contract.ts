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
  allowance: z
    .object({
      limit: z.number(),
      remaining: z.number(),
      counted: z.boolean(),
      resetsAt: time,
    })
    .optional(),
});
export type Result = z.infer<typeof result>;

export const cardData = z.object({ card: card.nullable() });
export const cardStateData = z.object({
  card: card.nullable(),
  state: z.enum(["preview", "open", "closed"]),
});
export const resultData = z.object({ result });
export const reportData = z.object({ received: z.literal(true) });

export const KNOWN_REASONS = [
  "SCOPE_NOT_ALLOWED",
  "HOST_ONLY",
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
};
