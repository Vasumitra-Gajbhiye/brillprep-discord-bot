/** What each message looks like. Nothing here talks to Discord or the service. */
import type { MessageFormat } from "../config";
import {
  LETTERS,
  REPORT_TYPES,
  type Allowance,
  type BookedCheck,
  type Card,
  type Continuation,
  type DueCheck,
  type Letter,
  type Line,
  type Me,
  type Problem,
  type Result,
} from "../api/contract";
import { makeId, parseId, type Verb } from "../discord/ids";
import { ago, escapeMarkdown as plain, small, timestamp } from "../discord/text";
import { fits, type Block, type Button, type View } from "../discord/view";
import {
  allowanceLeft,
  COPY,
  guessedLine,
  historyEntry,
  lastOne,
  NEEDS_FRESH_CARD,
  noneLeft,
  problemText,
  REPORT_LABELS,
  WEBSITE,
} from "./copy";

const GREEN = 0x1f8b4c;
const RED = 0xda373c;

/** Beside words, so colour is never the only sign. An emoji brings its own colour. */
const RIGHT = "✅";
const WRONG = "❌";

/** Between a letter and its option, and before a mark. */
const GAP = "\u2003";

const text = (value: string): Block => ({ type: "text", text: value });
const buttons = (...list: Button[]): Block => ({ type: "buttons", buttons: list });

const freshButton: Button = { id: makeId("fresh"), label: "Start a fresh question", primary: true };
const reportButton = (ref: string): Button => ({ id: makeId("report", ref), label: "Report" });
const doneButton: Button = { id: makeId("finish"), label: "Done" };
const webButton = ({ label, url }: Continuation): Button => ({ label, url });
const checkButton = (topic: string, ref?: string): Button => ({
  id: makeId("check", ref),
  label: `Try the ${topic} check`,
  primary: true,
});

const ID_MAX = 100;

/**
 * Finish asks the service nothing, so its ID carries what to say about a check:
 * when it is ready, in seconds, and the topic. A long topic is left out.
 */
export function finishButton(ref: string, check?: BookedCheck): Button {
  const label = "Finish";
  if (check) {
    const seconds = Math.floor(Date.parse(check.from) / 1000);
    const topic = Buffer.from(check.topic).toString("base64url");
    const id = makeId("finish", ref, `${seconds}-${topic}`);
    if (id.length <= ID_MAX) return { id, label };
  }
  return { id: makeId("finish", ref), label };
}

/** What Finish leaves behind. The words never depend on how long they were away. */
function doneLine(extra: string, now = Date.now()): string {
  const match = /^(\d{1,12})-([\w-]+)$/.exec(extra);
  if (!match) return COPY.done;
  const from = Number(match[1]) * 1000;
  const topic = Buffer.from(match[2]!, "base64url").toString();
  return from <= now
    ? COPY.doneCheckReady(topic)
    : COPY.doneCheckBooked(topic, new Date(from).toISOString());
}

const LIST_ITEM = /^(?:• |\d+\. )/;

/** One paragraph for each line. List items stay together. */
function paragraphs(lines: Line[]): Block[] {
  const blocks: Block[] = [];
  let inList = false;
  for (const line of lines) {
    if (line.type === "image") {
      blocks.push({ type: "image", url: line.url, alt: line.alt });
      inList = false;
      continue;
    }
    const last = blocks.at(-1);
    const isItem = LIST_ITEM.test(line.text);
    if (isItem && inList && last?.type === "text") last.text += `\n${plain(line.text)}`;
    else blocks.push(text(plain(line.text)));
    inList = isItem;
  }
  return blocks;
}

/** A bold heading with one step on each line under it. */
function section(heading: string, lines: Line[]): Block[] {
  const blocks: Block[] = [text(`**${heading}**`)];
  for (const line of lines) {
    const last = blocks.at(-1);
    if (line.type === "image") blocks.push({ type: "image", url: line.url, alt: line.alt });
    else if (last?.type === "text") last.text += `\n${plain(line.text)}`;
    else blocks.push(text(plain(line.text)));
  }
  return blocks;
}

/* ------------------------------- the card ------------------------------- */

const CHOICES = new RegExp(
  LETTERS.map((letter) => `^\\*\\*${letter}\\*\\*${GAP}.*$`).join("\n"),
  "m",
);

function question(card: Card): Block[] {
  const choices = card.choices.map(
    ({ letter, text: option }) => `**${letter}**${GAP}${plain(option.replaceAll("\n", " "))}`,
  );
  return [
    { type: "text", role: "label", text: plain(card.label) },
    ...paragraphs(card.stem),
    text(choices.join("\n")),
  ];
}

function letterRow(ref: string, state: { locked?: boolean; picked?: Letter } = {}): Block {
  return buttons(
    ...LETTERS.map((letter) => ({
      id: makeId("answer", ref, letter),
      label: letter,
      disabled: state.locked,
      primary: letter === state.picked,
    })),
  );
}

const foot = (value: string): Block => ({ type: "text", role: "foot", text: value });
const sharedFoot = (card: Card) => foot(`Only you see your result · ${plain(card.source)}`);

export const sharedCard = (card: Card): View => ({
  blocks: [...question(card), letterRow(card.ref), sharedFoot(card)],
});

export const closedCard = (card: Card): View => ({
  blocks: [
    ...question(card),
    buttons({ id: makeId("myResult", card.ref), label: "See my result" }),
    foot(`Closed by the host · Your result is saved · ${plain(card.source)}`),
  ],
});

/**
 * A student's own question. The service calls it private because nobody else
 * can answer it, but everyone sees it when `isPublic`. `above` says why this
 * card came, unless it was open already.
 */
export function privateCard(card: Card, isPublic: boolean, above?: string): View {
  const line = card.resumed ? COPY.resumed : above;
  return {
    ...(line ? { above: small(line) } : {}),
    blocks: [
      ...question(card),
      letterRow(card.ref),
      buttons(reportButton(card.ref)),
      foot(`${plain(card.source)} · ${isPublic ? COPY.publicFoot : COPY.privateFoot}`),
    ],
  };
}

/* ---------- a student's own card, redrawn from its own message ---------- */

export type PrivateCard = { question: Block[]; foot: Block };

/** The question on this message, or null when it isn't a question card. */
export function readCard(view: View): PrivateCard | null {
  const at = view.blocks.findIndex((block) => block.type === "text" && CHOICES.test(block.text));
  const block = view.blocks[at];
  const last = view.blocks.at(-1);
  if (block?.type !== "text" || last?.type !== "text") return null;
  const match = CHOICES.exec(block.text)!;
  // An embed keeps its pictures after the options, and later lines in the same text.
  const kept: Block[] = [{ ...block, text: block.text.slice(0, match.index + match[0].length) }];
  for (const next of view.blocks.slice(at + 1)) {
    if (next.type !== "image") break;
    kept.push(next);
  }
  return { question: [...view.blocks.slice(0, at), ...kept], foot: last };
}

const lockedLetters = (ref: string, picked: Letter) => letterRow(ref, { locked: true, picked });

export const checkingCard = (card: PrivateCard, ref: string, picked: Letter): View => ({
  blocks: [...card.question, lockedLetters(ref, picked), text(small(COPY.checking)), card.foot],
});

export const answeredCard = (card: PrivateCard, ref: string, picked: Letter): View => ({
  blocks: [...card.question, lockedLetters(ref, picked), card.foot],
});

export const failedCard = (card: PrivateCard, ref: string, picked: Letter): View => ({
  blocks: [
    ...card.question,
    lockedLetters(ref, picked),
    text(COPY.answerFailed(picked)),
    buttons(tryAgainButton(ref, picked)),
    card.foot,
  ],
});

function markChoices(blocks: Block[], { selected, answer }: Result): Block[] {
  const mark = (letter: string) => {
    if (letter === answer) {
      return `${RIGHT} ${selected === answer ? "your answer, correct" : "correct answer"}`;
    }
    return letter === selected ? `${WRONG} your answer` : "";
  };
  const line = new RegExp(`^\\*\\*([A-D])\\*\\*${GAP}.*$`, "gm");
  return blocks.map((block) => {
    if (block.type !== "text") return block;
    return {
      ...block,
      text: block.text.replace(CHOICES, (choices) =>
        choices.replace(line, (whole, letter: string) =>
          mark(letter) ? `${whole}${GAP}${mark(letter)}` : whole,
        ),
      ),
    };
  });
}

/* ------------------------------ the result ------------------------------ */

/**
 * Green or red words. Discord only colours text inside a code block, and not in
 * every app. `diff` still reads as words there, where `ansi` can show its raw
 * codes. The answer stays outside, so values and symbols keep their formatting.
 */
const verdictBlock = (correct: boolean) =>
  `\`\`\`diff\n${correct ? `+ ${RIGHT} Correct` : `- ${WRONG} Not quite`}\n\`\`\``;

/** Their own progress on this idea, never anyone else's. */
function comparisonLine({ comparison, answeredAt }: Result): Block[] {
  if (!comparison) return [];
  const { missedAt } = comparison;
  const sameDay = missedAt.slice(0, 10) === answeredAt.slice(0, 10);
  return [text(sameDay ? COPY.overcameToday : COPY.overcame(missedAt))];
}

/** This answer is one of today's questions, and there are none left. */
const atLimit = ({ allowance }: Result) => allowance?.counted === true && allowance.remaining <= 0;

/** One way forward at most, and Finish always last. */
function resultButtons(result: Result): Block {
  const { cardRef: ref, dueCheck, bookedCheck, continuation } = result;
  const offers = (action: string) => result.actions.includes(action);
  const web = (offers("web") && continuation) || (atLimit(result) && WEBSITE);
  return buttons(
    ...(offers("retry")
      ? [{ id: makeId("retry", ref), label: "Try another like this", primary: true }]
      : offers("check") && dueCheck
        ? [checkButton(dueCheck.topic, ref)]
        : offers("practice")
          ? [{ id: makeId("practice", ref), label: "Next question", primary: true }]
          : []),
    ...(offers("guessed") ? [{ id: makeId("guessed", ref), label: "I guessed" }] : []),
    ...(web ? [webButton(web)] : []),
    ...(offers("report") ? [reportButton(ref)] : []),
    // A check that is already waiting says so, whenever its idea was met.
    finishButton(ref, dueCheck ? { topic: dueCheck.topic, from: dueCheck.metAt } : bookedCheck),
  );
}

/** What is left of today, small and last. At the limit, the message leads to its button. */
function resultEnd(result: Result): Block[] {
  const { allowance, firstAnswer } = result;
  const row = resultButtons(result);
  if (!allowance?.counted) return [row];
  if (!atLimit(result)) return [row, text(small(allowanceLeft(allowance)))];
  // Any of today's results can be opened again, and only one of them was the last.
  return [text((firstAnswer ? lastOne : noneLeft)(allowance.resetsAt)), row];
}

/** The working on its own, in as many messages as it needs. */
function workingViews(blocks: Block[], format: MessageFormat, accent: number): View[] {
  const pieces: Block[] = blocks.flatMap((block) =>
    block.type === "text" ? block.text.split("\n").map(text) : [block],
  );
  const views: View[] = [];
  let current: Block[] = [];
  for (const piece of pieces) {
    const last = current.at(-1);
    const next: Block[] =
      piece.type === "text" && last?.type === "text"
        ? [...current.slice(0, -1), text(`${last.text}\n${piece.text}`)]
        : [...current, piece];
    if (current.length && !fits({ blocks: next }, format)) {
      views.push({ accent, blocks: current });
      current = [piece];
    } else current = next;
  }
  return [...views, { accent, blocks: current }];
}

/**
 * The marked result, usually one message. With `card`, the question stays on
 * top. When it won't all fit, the working moves to a message of its own.
 */
export function resultViews(
  result: Result,
  format: MessageFormat,
  { card, isPublic = false }: { card?: PrivateCard; isPublic?: boolean } = {},
): View[] {
  const { correct, selected, answer, note } = result;
  // An option that is a sentence brings its own full stop.
  const right = `${answer}, ${plain(result.answerText).replace(/\.$/, "")}`;
  const verdict: Block[] = [
    ...(result.firstAnswer
      ? []
      : [
          text(
            small(
              `You answered this ${timestamp(result.answeredAt, "R")}. Your first answer, ${selected}, is the one that counts.`,
            ),
          ),
        ]),
    text(`${verdictBlock(correct)}\n**${correct ? "" : "It's "}${right}.**`),
    ...comparisonLine(result),
    ...(result.guessed ? [text(small(guessedLine(isPublic)))] : []),
    ...(correct
      ? []
      : note?.length
        ? section(`Why not ${selected}`, note)
        : [text(`You chose ${selected}.`)]),
  ];
  const working = [
    ...section("Working", result.summary),
    ...(result.examTip?.length ? section("Exam tip", result.examTip) : []),
  ];
  const end = resultEnd(result);
  const accent = correct ? GREEN : RED;
  const top: Block[] = card ? [...markChoices(card.question, result), { type: "rule" }] : [];

  const whole: View = { accent, blocks: [...top, ...verdict, ...working, ...end] };
  if (fits(whole, format)) return [whole];
  const short: View = { accent, blocks: [...top, ...verdict, ...end] };
  if (fits(short, format)) return [short, ...workingViews(working, format, accent)];
  if (!card) throw new Error("A result doesn't fit in a Discord message");
  return [
    { accent, blocks: [...markChoices(card.question, result), card.foot] },
    ...resultViews(result, format, { isPublic }),
  ];
}

/* ------------------------------- controls ------------------------------- */

const idOf = (button: Button) => (button.id === undefined ? null : parseId(button.id));
const isVerb = (button: Button, ...verbs: Verb[]) =>
  verbs.some((verb) => idOf(button)?.verb === verb);
const isAnswerable = (view: View) =>
  view.blocks.some(
    (block) => block.type === "buttons" && block.buttons.some((button) => isVerb(button, "answer")),
  );

/** Changes the row that has one of these buttons on it, and nothing else. */
function changeRow(view: View, verbs: Verb[], change: (row: Button[]) => Block[]): View {
  return {
    ...view,
    blocks: view.blocks.flatMap((block) =>
      block.type === "buttons" && block.buttons.some((button) => isVerb(button, ...verbs))
        ? change(block.buttons)
        : [block],
    ),
  };
}

const swap = (row: Button[], verb: Verb, ...replacement: Button[]) =>
  row.flatMap((button) => (isVerb(button, verb) ? replacement : [button]));

/** The menu opens above the buttons, which stay, and Report becomes Cancel. */
export const openReport = (view: View, ref: string): View =>
  changeRow(view, ["report"], (row) => [
    {
      type: "menu",
      id: makeId("reportPick", ref),
      placeholder: COPY.reportPlaceholder,
      options: REPORT_TYPES.map((value) => ({ value, label: REPORT_LABELS[value] })),
    },
    buttons(...swap(row, "report", { id: makeId("reportCancel", ref), label: "Cancel" })),
  ]);

const withoutMenu = (view: View): View => ({
  ...view,
  blocks: view.blocks.filter(({ type }) => type !== "menu"),
});

export const closeReport = (view: View, ref: string): View =>
  changeRow(withoutMenu(view), ["reportCancel"], (row) => [
    buttons(...swap(row, "reportCancel", reportButton(ref))),
  ]);

export const reported = (view: View): View =>
  changeRow(withoutMenu(view), ["reportCancel"], (row) => {
    const left = swap(row, "reportCancel");
    return [
      text(small(isAnswerable(view) ? COPY.reportedUnanswered : COPY.reportedAnswered)),
      ...(left.length ? [buttons(...left)] : []),
    ];
  });

const FORWARD: Verb[] = ["retry", "guessed", "check", "practice"];

/** A result once its way forward has been taken. */
export const movedOn = (view: View, line?: string, finish?: Button): View =>
  changeRow(view, FORWARD, (row) => {
    const left = row.filter((button) => !isVerb(button, ...FORWARD));
    return [
      ...(line ? [text(line)] : []),
      buttons(...(finish ? swap(left, "finish", finish) : left)),
    ];
  });

/** Everything stays readable. Only the buttons go. */
export function finished(view: View, extra: string): View {
  const isControl = (block: Block) => block.type === "buttons" || block.type === "menu";
  const at = view.blocks.findIndex(isControl);
  const done = text(small(doneLine(extra)));
  return {
    ...view,
    blocks: view.blocks.flatMap((block, index) => {
      if (index === at) return [done];
      return isControl(block) ? [] : [block];
    }),
  };
}

/* -------------------------------- notices -------------------------------- */

const tryAgainButton = (ref: string, letter: Letter): Button => ({
  id: makeId("tryAgain", ref, letter),
  label: "Try again",
  primary: true,
});

export const notice = (body: string, ...row: Button[]): View => ({
  blocks: [text(body), ...(row.length ? [buttons(...row)] : [])],
});

const webAndDone = (continuation?: Continuation) => [
  ...(continuation ? [webButton(continuation)] : []),
  doneButton,
];

export const problemNotice = (problem: Problem): View => {
  if (NEEDS_FRESH_CARD.has(problem.reason)) return notice(problemText(problem), freshButton);
  if (problem.reason === "DAILY_LIMIT") {
    return notice(problemText(problem), ...webAndDone(problem.continuation ?? WEBSITE));
  }
  const isSetup = problem.reason === "SCOPE_NOT_ALLOWED" || problem.reason === "UNAVAILABLE";
  return { ...notice(problemText(problem)), onlyForThem: isSetup };
};

export const someoneElsesNotice = () => notice(COPY.someoneElses);
export const expiredNotice = () => problemNotice({ reason: "CARD_NOT_FOUND" });
export const noStockNotice = (continuation?: Continuation) =>
  notice(COPY.noStock, ...webAndDone(continuation));
export const noMatchNotice = () => notice(COPY.noMatch, doneButton);
export const checkingNotice = () => notice(small(COPY.checking));
export const answerFailedNotice = (ref: string, letter: Letter) =>
  notice(COPY.answerFailed(letter), tryAgainButton(ref, letter));
export const resultFailedNotice = (ref: string) =>
  notice(COPY.resultFailed, { id: makeId("myResult", ref), label: "Try again", primary: true });
export const cardFailedNotice = (retry: "fresh" | "check" | "practice" = "fresh") =>
  notice(COPY.cardFailed, { id: makeId(retry), label: "Try again", primary: true });

/** The same words on day 3 and on day 30. Nothing says how long they were away. */
export function checkOffer({ topic, metAt }: DueCheck, { remaining, resetsAt }: Allowance): View {
  const ready = COPY.checkReady(topic, metAt);
  if (remaining > 0) {
    return notice(ready, checkButton(topic), { id: makeId("practice"), label: "Something new" });
  }
  // Something new would lead straight to the limit, so say so here. The check is still free.
  return {
    blocks: [
      text(ready),
      text(noneLeft(resetsAt)),
      buttons(checkButton(topic), ...webAndDone(WEBSITE)),
    ],
  };
}

/* ----------------------------- /me and /forget ----------------------------- */

/** What a student can see about themselves. Nobody else's numbers are here. */
export function mePanel({ allowance, dueCheck, openCard, recent }: Me): View {
  const { remaining, resetsAt } = allowance;
  const openable = recent.filter(({ withdrawn }) => !withdrawn);
  const history = recent.map(
    (result) => `${plain(historyEntry(result))} · ${timestamp(result.answeredAt, "R")}`,
  );
  return {
    blocks: [
      ...(remaining > 0
        ? [text(`${COPY.me}\n${allowanceLeft(allowance)}`)]
        : [text(COPY.me), text(noneLeft(resetsAt))]),
      ...(dueCheck ? [text(COPY.checkReady(dueCheck.topic, dueCheck.metAt))] : []),
      text(history.join("\n") || COPY.noHistory),
      ...(openable.length
        ? [
            {
              type: "menu",
              id: makeId("openResult"),
              placeholder: COPY.openResult,
              options: openable.map((result) => ({
                value: result.cardRef,
                label: `${historyEntry(result)} · ${ago(result.answeredAt)}`,
              })),
            } satisfies Block,
          ]
        : []),
      buttons(
        ...(dueCheck ? [checkButton(dueCheck.topic)] : []),
        ...(openCard
          ? [{ id: makeId("practice"), label: "Continue your question", primary: !dueCheck }]
          : []),
        ...webAndDone(remaining > 0 ? undefined : WEBSITE),
      ),
      foot(COPY.meFoot),
    ],
  };
}

export const meFailedNotice = () =>
  notice(COPY.meFailed, { id: makeId("me"), label: "Try again", primary: true });

const forgetButton = (label: string): Button => ({ id: makeId("forget"), label, danger: true });
export const forgetQuestion = () =>
  notice(COPY.forgetAsk, forgetButton("Delete my records"), {
    id: makeId("keep"),
    label: "Keep them",
  });
export const forgetFailedNotice = () => notice(COPY.forgetFailed, forgetButton("Try again"));

/* --------------------------------- host --------------------------------- */

const LABEL_MAX = 80;

const swapButton = (label = "Swap question"): Button => ({ id: makeId("hostSwap"), label });
const cancelButton = (ref?: string): Button => ({ id: makeId("hostCancel", ref), label: "Cancel" });

export function hostPreview(card: Card, channel: string): View {
  const post = `Post to ${channel}`;
  return {
    above: COPY.preview,
    blocks: [...question(card), letterRow(card.ref, { locked: true }), sharedFoot(card)],
    below: [
      {
        id: makeId("hostPost", card.ref),
        label: post.length > LABEL_MAX ? `${post.slice(0, LABEL_MAX - 1)}…` : post,
        primary: true,
      },
      swapButton(),
      cancelButton(card.ref),
    ],
  };
}

export const withHostNote = (preview: View, note: string): View => ({
  ...preview,
  above: `${COPY.preview}\n${note}`,
});

/** Two previews of one question have the same words, whatever their refs are. */
export const sameQuestion = (a: View, b: View) =>
  JSON.stringify(readCard(a)?.question) === JSON.stringify(readCard(b)?.question);

export const hostSwapNotice = (body: string): View => notice(body, swapButton(), cancelButton());
export const hostPreviewFailed = (): View =>
  notice(COPY.cardFailed, { ...swapButton("Try again"), primary: true }, cancelButton());

/** A public card, and the format it was posted in. An edit can't change that. */
export type PostedMessage = { format: MessageFormat; messageId: string };

export const closeButton = (ref: string, { format, messageId }: PostedMessage): Button => ({
  id: makeId("hostClose", ref, `${format === "layout" ? "l" : "e"}${messageId}`),
  label: "Close card",
});

/** Reads back the part of a Close button's ID that names the message. */
export function closeTarget(extra: string): PostedMessage | null {
  const match = /^([le])(\d{17,20})$/.exec(extra);
  return match && { format: match[1] === "l" ? "layout" : "embed", messageId: match[2]! };
}

/** The card ref on a public question card, or null for any other message. */
export function cardRefOf(view: View): string | null {
  for (const block of view.blocks) {
    if (block.type !== "buttons") continue;
    for (const button of block.buttons) {
      const id = idOf(button);
      if (id?.verb === "answer" || id?.verb === "myResult") return id.ref;
    }
  }
  return null;
}
