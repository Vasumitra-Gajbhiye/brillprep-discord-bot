/** Every word a student or host reads. */
import type { Problem, ReportType } from "../api/contract";
import { timestamp } from "../discord/text";

export const REPORT_LABELS: Record<ReportType, string> = {
  INCORRECT_ANSWER: "The answer seems wrong",
  DIAGRAM_UNCLEAR_OR_MISSING: "The diagram is missing or unclear",
  TYPO_OR_FORMATTING: "Typo or formatting problem",
  AMBIGUOUS_QUESTION: "The question is unclear",
  SYLLABUS_MISMATCH: "Not on my syllabus",
  OTHER: "Something else",
};

export const COPY = {
  checking: "Checking your answer…",
  reportPlaceholder: "What's wrong with this question?",
  reportedAnswered:
    "Reported. A reviewer will check it. Your result stays as it is unless the question is corrected.",
  reportedUnanswered: "Reported. A reviewer will check it. You can still answer.",
  reportFailed: "**Couldn't send that just now.** Press Report to try again.",
  done: "Done for now.",
  resumed: "You still have this one open.",
  noStock:
    "**That's every question we have ready right now.** New ones are being reviewed. This isn't a limit, and nothing was used up.",
  cardFailed: "**Couldn't get a question just now.** Nothing was used up.",
  resultFailed: "**Couldn't open your result just now.** It's still saved.",
  answerFailed: (letter: string) =>
    `**Couldn't check that just now.** Your answer, ${letter}, is safe to send again. It won't be counted twice.`,
  withdrawnCard: "**We've withdrawn this question to check it.**",

  preview: "**Preview.** Nobody else sees anything until you post.",
  posted: (channel: string) =>
    `**Posted to ${channel}.** Students answer privately. You can't see who chose what.`,
  closed: "**Closed.** Students who answered can still open their own result.",
  closedWithdrawn: "**Closed.** This question was withdrawn, so its results are hidden too.",
  closedNotUpdated: (channel: string) =>
    `**Closed, but the message in ${channel} couldn't be updated.** Nobody new can answer it.`,
  closeFailed: "**Couldn't close that just now.** Students can still answer it.",
  postFailed: "**Couldn't post that just now.** Nothing was posted.",
  sendFailed: (channel: string) =>
    `**Couldn't post to ${channel}.** This question was closed. Swap it to try again.`,
  missingPermissions: (channel: string, names: string[]) =>
    `**BrillPrep can't post in ${channel} yet.** It needs: ${names.join(", ")}.`,
  onlyQuestion: "This is the only question ready to post.",
  notACard: "**That isn't a BrillPrep question you can close.**",
} as const;

/** Why something didn't work, what it cost the student, and what to do next. */
export function problemText(problem: Problem): string {
  switch (problem.reason) {
    case "ITEM_WITHDRAWN":
      return "**We've withdrawn this question to check it.** Nothing is counted against you.";
    case "CARD_CLOSED":
      return "**This card has closed.** You can still practise privately.";
    case "CARD_NOT_FOUND":
      return "**This card has expired.**";
    case "NOT_ANSWERED":
      return "**You didn't answer this one before it closed.** You can still practise privately.";
    case "NOT_YOUR_CARD":
      return "**This card belongs to someone else.**";
    case "CARD_NOT_OPEN":
      return "**This one isn't open yet.**";
    case "PAUSED":
      return "**Practice is paused here for now.** Results you already have still open.";
    case "SCOPE_NOT_ALLOWED":
      return "**Practice isn't set up in this channel.**";
    case "HOST_ONLY":
      return "**Only a host can do this.**";
    case "TOO_FAST":
      return "**One moment.** Try that again in a few seconds.";
    case "DAILY_LIMIT": {
      const more = problem.resetsAt
        ? ` More questions unlock at ${timestamp(problem.resetsAt, "t")}.`
        : "";
      return `**You've done today's ${problem.limit ?? "questions"}.** Your worked answers are above.${more}`;
    }
    case "UNAVAILABLE":
    case "FAILED":
      return "**Practice is unavailable right now.** Nothing you did was lost.";
  }
}

/** Problems with the card itself. The way forward is a different question. */
export const NEEDS_FRESH_CARD: ReadonlySet<Problem["reason"]> = new Set([
  "ITEM_WITHDRAWN",
  "CARD_CLOSED",
  "CARD_NOT_FOUND",
  "NOT_ANSWERED",
  "NOT_YOUR_CARD",
]);
