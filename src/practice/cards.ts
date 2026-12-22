/** What each message looks like. Nothing here talks to Discord or the service. */
import type { MessageFormat } from "../config";
import {
  LETTERS,
  REPORT_TYPES,
  type Card,
  type Letter,
  type Line,
  type Problem,
  type Result,
} from "../api/contract";
import { makeId, parseId, type Verb } from "../discord/ids";
import { escapeMarkdown as plain, small, timestamp } from "../discord/text";
import { fits, type Block, type Button, type View } from "../discord/view";
import { COPY, NEEDS_FRESH_CARD, problemText, REPORT_LABELS } from "./copy";

const GREEN = 0x1f8b4c;
const GREY = 0x80848e;

/** Between a letter and its option, and before a mark. */
const GAP = "\u2003";

const text = (value: string): Block => ({ type: "text", text: value });
const buttons = (...list: Button[]): Block => ({ type: "buttons", buttons: list });

const freshButton: Button = { id: makeId("fresh"), label: "Start a fresh question", primary: true };
const reportButton = (ref: string): Button => ({ id: makeId("report", ref), label: "Report" });
const finishButton = (ref?: string, label = "Finish"): Button => ({
  id: makeId("finish", ref),
  label,
});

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

export const privateCard = (card: Card): View => ({
  ...(card.resumed ? { above: small(COPY.resumed) } : {}),
  blocks: [
    ...question(card),
    letterRow(card.ref),
    buttons(reportButton(card.ref)),
    foot(`${plain(card.source)} · Only you can see this card`),
  ],
});

/* ------------- a private card, redrawn from its own message ------------- */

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
      return selected === answer ? "✓ your answer, correct" : "✓ correct answer";
    }
    return letter === selected ? "← your answer" : "";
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

function allowanceLine({ allowance }: Result): Block[] {
  if (!allowance?.counted) return [];
  const left =
    allowance.remaining > 0
      ? `${allowance.remaining} of ${allowance.limit} left today`
      : "That was today's last one";
  return [text(small(`${left} · more at ${timestamp(allowance.resetsAt, "t")}`))];
}

/** The working on its own, in as many messages as it needs. */
function workingViews(blocks: Block[], format: MessageFormat): View[] {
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
      views.push({ blocks: current });
      current = [piece];
    } else current = next;
  }
  return [...views, { blocks: current }];
}

/**
 * The marked result, usually one message. With `card`, the question stays on
 * top. When it won't all fit, the working moves to a message of its own.
 */
export function resultViews(result: Result, format: MessageFormat, card?: PrivateCard): View[] {
  const { correct, selected, answer, note, cardRef } = result;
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
    text(correct ? `**Correct. ${right}.**` : `**Not quite. It's ${right}.**`),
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
  const end = [
    buttons(
      ...(result.actions.includes("report") ? [reportButton(cardRef)] : []),
      finishButton(cardRef),
    ),
    ...allowanceLine(result),
  ];
  const accent = correct ? GREEN : GREY;
  const top: Block[] = card ? [...markChoices(card.question, result), { type: "rule" }] : [];

  const whole: View = { accent, blocks: [...top, ...verdict, ...working, ...end] };
  if (fits(whole, format)) return [whole];
  const short: View = { accent, blocks: [...top, ...verdict, ...end] };
  if (fits(short, format)) return [short, ...workingViews(working, format)];
  if (!card) throw new Error("A result doesn't fit in a Discord message");
  return [
    { blocks: [...markChoices(card.question, result), card.foot] },
    ...resultViews(result, format),
  ];
}

/* ------------------------------- controls ------------------------------- */

const verbOf = (id: string) => parseId(id)?.verb;
const hasButton = (block: Block | undefined, verb: Verb) =>
  block?.type === "buttons" && block.buttons.some((button) => verbOf(button.id) === verb);
const isControl = (block: Block) => block.type === "buttons" || block.type === "menu";
const isAnswerable = (view: View) => view.blocks.some((block) => hasButton(block, "answer"));

/** The row of buttons with Report on it becomes the menu. */
export function openReport(view: View, ref: string): View {
  return {
    ...view,
    blocks: view.blocks.flatMap((block): Block[] =>
      hasButton(block, "report")
        ? [
            {
              type: "menu",
              id: makeId("reportPick", ref),
              placeholder: COPY.reportPlaceholder,
              options: REPORT_TYPES.map((value) => ({ value, label: REPORT_LABELS[value] })),
            },
            buttons({ id: makeId("reportCancel", ref), label: "Cancel" }),
          ]
        : [block],
    ),
  };
}

function replaceMenu(view: View, replacement: Block[]): View {
  return {
    ...view,
    blocks: view.blocks.flatMap((block): Block[] => {
      if (block.type === "menu") return replacement;
      return hasButton(block, "reportCancel") ? [] : [block];
    }),
  };
}

export const closeReport = (view: View, ref: string): View =>
  replaceMenu(view, [
    isAnswerable(view) ? buttons(reportButton(ref)) : buttons(reportButton(ref), finishButton(ref)),
  ]);

export const reported = (view: View, ref: string): View =>
  replaceMenu(
    view,
    isAnswerable(view)
      ? [text(small(COPY.reportedUnanswered))]
      : [text(small(COPY.reportedAnswered)), buttons(finishButton(ref))],
  );

/** Everything stays readable. Only the buttons go. */
export function finished(view: View): View {
  const at = view.blocks.findIndex(isControl);
  const done = text(small(COPY.done));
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

export const problemNotice = (problem: Problem): View => {
  if (NEEDS_FRESH_CARD.has(problem.reason)) return notice(problemText(problem), freshButton);
  if (problem.reason === "DAILY_LIMIT") {
    return notice(problemText(problem), finishButton(undefined, "Done"));
  }
  return notice(problemText(problem));
};

export const expiredNotice = () => problemNotice({ reason: "CARD_NOT_FOUND" });
export const noStockNotice = () => notice(COPY.noStock, finishButton(undefined, "Done"));
export const checkingNotice = () => notice(small(COPY.checking));
export const answerFailedNotice = (ref: string, letter: Letter) =>
  notice(COPY.answerFailed(letter), tryAgainButton(ref, letter));
export const resultFailedNotice = (ref: string) =>
  notice(COPY.resultFailed, { id: makeId("myResult", ref), label: "Try again", primary: true });
export const cardFailedNotice = () =>
  notice(COPY.cardFailed, { ...freshButton, label: "Try again" });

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
      const id = parseId(button.id);
      if (id?.verb === "answer" || id?.verb === "myResult") return id.ref;
    }
  }
  return null;
}
