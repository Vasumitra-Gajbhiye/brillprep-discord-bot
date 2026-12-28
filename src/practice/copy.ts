/** Every word a student or host reads. */
import type { Allowance, Continuation, Problem, RecentResult, ReportType } from "../api/contract";
import { escapeMarkdown as plain, timestamp } from "../discord/text";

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
  doneCheckBooked: (topic: string, from: string) =>
    `Done for now. A fresh ${plain(topic)} check will be ready from ${timestamp(from, "D")}. No reminders. It will be here when you open practice.`,
  doneCheckReady: (topic: string) =>
    `Done for now. Your ${plain(topic)} check is ready whenever you want it.`,
  publicFoot: "Run /physics for your own question",
  privateFoot: "Only you can see this card",
  someoneElses:
    "**This is someone else's question.** Want one of your own? Run /physics to get started.",
  resumed: "You still have this one open.",
  noStock:
    "**That's every question we have ready right now.** New ones are being reviewed. This isn't a limit, and nothing was used up.",
  noMatch:
    "**No more questions on this idea right now.** This isn't a limit, and nothing was used up.",
  guessed: "Marked as a guess.",
  afterGuess: "Thanks for saying. Here's one more on the same idea.",
  overcameToday: "Earlier this caught you out. This time you got it, on a new question.",
  overcame: (missedAt: string) =>
    `This caught you out on ${timestamp(missedAt, "D")}. This time you got it, on a new question.`,
  checkReady: (topic: string, metAt: string) =>
    `**Your ${plain(topic)} check is ready.** One new question on something you met ${timestamp(metAt, "R")}. It's free and doesn't use today's questions.`,
  cardFailed: "**Couldn't get a question just now.** Nothing was used up.",
  resultFailed: "**Couldn't open your result just now.** It's still saved.",
  answerFailed: (letter: string) =>
    `**Couldn't check that just now.** Your answer, ${letter}, is safe to send again. It won't be counted twice.`,
  withdrawnCard: "**We've withdrawn this question to check it.**",

  me: "**Your practice**",
  noHistory: "Nothing here yet. Your results will be here once you answer a question.",
  openResult: "Open a result",
  meFoot: "Only you can see this · /forget deletes your practice records",
  meFailed: "**Couldn't open your practice just now.** Nothing was lost.",
  forgetAsk:
    "**Delete your practice records?** This deletes your answers, results and today's count, for every server. Reports you sent stay, without anything that links them to you. Messages already in a channel stay there. This can't be undone.",
  forgotten: "**Your practice records are deleted.** If you practise again, you'll start fresh.",
  kept: "Nothing was deleted.",
  forgetFailed:
    "**Couldn't confirm that just now.** Your records may still be there. It's safe to try again.",

  preview: "**Preview.** Nobody else sees anything until you post.",
  posted: (channel: string) =>
    `**Posted to ${channel}.** Students answer privately. You can't see who chose what.\nTo talk it through, start a thread on the question and put the working in spoilers.`,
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
  limitSet: (limit: number, previous: number) =>
    `**The daily limit in this server is now ${limit}.** ${
      limit === previous ? "" : `It was ${previous}. `
    }That's how many practice questions each person can answer in a day, from their next click. Questions a host posts don't count.`,
  limitFailed:
    "**Couldn't confirm that just now.** The daily limit may or may not have changed. It's safe to run the command again. If this keeps happening, the BrillPrep website may need its update.",
  limitNotSupported:
    "**The daily limit can't be changed from Discord yet.** The BrillPrep website may need its update first. Nothing was changed.",
  limitPaused:
    "**Practice is switched off everywhere for now.** The daily limit can't be changed until it's back on.",
  limitNotSetUp: "**Practice isn't set up in this server.** Nothing was changed.",
  limitUnavailable: "**The daily limit can't be changed right now.** Nothing was changed.",
  notACard: "**That isn't a BrillPrep question you can close.**",
} as const;

/** Nobody else sees a guess marked on a private message. */
export const guessedLine = (isPublic: boolean) =>
  isPublic ? COPY.guessed : `${COPY.guessed} Only you can see that.`;

/** Where to go at the daily limit, unless the service sends somewhere better. */
export const WEBSITE: Continuation = {
  label: "Practise on BrillPrep",
  url: "https://brillprep.com",
};

/** Always sent with a website button. */
const keepGoing = (resetsAt?: string) =>
  `${resetsAt ? `More unlock here at ${timestamp(resetsAt, "t")}. ` : ""}You can keep practising at brillprep.com now.`;

/** With the answer that used the last of today's questions. */
export const lastOne = (resetsAt: string) =>
  `**That was today's last question. Thanks for practising!**\n${keepGoing(resetsAt)}`;

/** Any other time they have none left. */
export const noneLeft = (resetsAt?: string) =>
  `**You've done today's questions. Nice work!**\n${keepGoing(resetsAt)}`;

export const allowanceLeft = ({ limit, remaining, resetsAt }: Allowance) =>
  `${remaining} of ${limit} left today · more at ${timestamp(resetsAt, "t")}`;

/** One answer in a student's history: "Motion · Correct". */
export function historyEntry(result: RecentResult): string {
  // "9702 · Paper 1 practice · Motion" ends with the topic.
  const topic = result.label?.split(" · ").at(-1);
  if (result.withdrawn || !topic) return "Withdrawn";
  const right = result.guessed ? "Correct, marked as a guess" : "Correct";
  return `${topic} · ${result.correct ? right : "Not quite"}`;
}

/** Why something didn't work, what it cost the student, and what to do next. */
export function problemText(problem: Problem): string {
  switch (problem.reason) {
    case "ITEM_WITHDRAWN":
      return "**We've withdrawn this question to check it.** Nothing is counted against you.";
    case "CARD_CLOSED":
      return "**This card has closed.** You can still practise.";
    case "CARD_NOT_FOUND":
      return "**This card has expired.**";
    case "NOT_ANSWERED":
      return "**You didn't answer this one before it closed.** You can still practise privately.";
    case "NOT_YOUR_CARD":
      return "**This card belongs to someone else.**";
    case "CARD_NOT_OPEN":
      return "**This one isn't open yet.**";
    case "PAUSED":
      return "**Practice is paused here for now.** Your past results are saved.";
    case "SCOPE_NOT_ALLOWED":
      return "**Practice isn't set up in this channel.**";
    case "HOST_ONLY":
      return "**Only a host can do this.**";
    case "MANAGER_ONLY":
      return "**Only someone with Manage Server can do this.**";
    case "TOO_FAST":
      return "**One moment.** Try that again in a few seconds.";
    case "DAILY_LIMIT":
      return noneLeft(problem.resetsAt);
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
