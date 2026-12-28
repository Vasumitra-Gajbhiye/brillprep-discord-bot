import type { NextRequest } from "../api/client";
import { REPORT_TYPES, type Letter } from "../api/contract";
import { small } from "../discord/text";
import {
  answerFailedNotice,
  answeredCard,
  cardFailedNotice,
  checkingCard,
  checkingNotice,
  checkOffer,
  closeReport,
  failedCard,
  finishButton,
  finished,
  forgetFailedNotice,
  forgetQuestion,
  meFailedNotice,
  mePanel,
  movedOn,
  noMatchNotice,
  notice,
  noStockNotice,
  openReport,
  privateCard,
  problemNotice,
  readCard,
  reported,
  resultFailedNotice,
  resultViews,
} from "./cards";
import { COPY, guessedLine, NEEDS_FRESH_CARD } from "./copy";
import {
  begin,
  change,
  deliver,
  studentOf,
  type AnyInteraction,
  type Component,
  type Deps,
} from "./respond";

/**
 * `/physics`, and "Start a fresh question" on a notice. A check that is ready
 * is offered first, once, and never while another question is open. The command
 * replies in public. The button keeps to the message it is on.
 */
export async function startPractice(deps: Deps, i: AnyInteraction): Promise<void> {
  const reply = await begin(deps, i, { isPublic: !i.isMessageComponent() });
  // Practice goes ahead without this if it can't be read.
  const me = await deps.api.glance(studentOf(i));
  if (me.ok && me.data.dueCheck && !me.data.openCard) {
    await deliver(deps, i, reply, checkOffer(me.data.dueCheck, me.data.allowance));
    return;
  }
  const outcome = await deps.api.privateCard(studentOf(i));
  if (outcome.ok) {
    const { card, continuation } = outcome.data;
    const view = card ? privateCard(card, reply.isPublic) : noStockNotice(continuation);
    await deliver(deps, i, reply, view);
  } else if (outcome.problem.reason === "FAILED") {
    await deliver(deps, i, reply, cardFailedNotice());
  } else {
    await deliver(deps, i, reply, problemNotice(outcome.problem));
  }
}

/** A letter on any card, and "Try again", which sends the same letter. */
export async function answer(deps: Deps, i: Component, ref: string, letter: Letter): Promise<void> {
  const reply = await begin(deps, i, {
    waiting: (before) => {
      const card = readCard(before);
      return card ? checkingCard(card, ref, letter) : checkingNotice();
    },
  });
  const { isPublic } = reply;
  const card = reply.before && readCard(reply.before);
  const outcome = await deps.api.answer(studentOf(i), ref, letter);

  if (outcome.ok) {
    const { result } = outcome.data;
    if (card && deps.config.privateResult === "below") {
      const [first, ...rest] = resultViews(result, reply.format, { isPublic });
      await deliver(deps, i, reply, answeredCard(card, ref, result.selected), first!, ...rest);
      return;
    }
    const kept = card ?? undefined;
    const [first, ...rest] = resultViews(result, reply.format, { card: kept, isPublic });
    await deliver(deps, i, reply, first!, ...rest);
    return;
  }

  const { problem } = outcome;
  if (problem.reason === "FAILED") {
    const view = card ? failedCard(card, ref, letter) : answerFailedNotice(ref, letter);
    await deliver(deps, i, reply, view);
  } else if (card) {
    // A dead card becomes its notice. Otherwise the card comes back unchanged.
    const why = problemNotice(problem);
    if (NEEDS_FRESH_CARD.has(problem.reason)) await deliver(deps, i, reply, why);
    else await deliver(deps, i, reply, reply.before!, why);
  } else {
    await deliver(deps, i, reply, problemNotice(problem));
  }
}

/**
 * The way forward from a result. `ref` is the result's own card: the result
 * stays, and the next question goes underneath. From a notice there is no
 * `ref`, and the question takes the notice's place.
 *
 * The bot only passes on what was pressed. Whether there is such a question,
 * and whether it is free, is the service's to say.
 */
export async function moveOn(
  deps: Deps,
  i: Component,
  ref: string,
  request: NextRequest,
): Promise<void> {
  const { intent } = request;
  const guessed = intent === "retry" && request.guessed;
  const reply = await begin(deps, i);
  const result = ref ? reply.before : null;
  const outcome = await deps.api.next(studentOf(i), request);

  if (outcome.ok) {
    const { card, bookedCheck, continuation } = outcome.data;
    const next = card
      ? privateCard(card, reply.isPublic, guessed ? COPY.afterGuess : undefined)
      : intent === "practice"
        ? noStockNotice(continuation)
        : null;
    if (!result) {
      await deliver(deps, i, reply, next ?? noMatchNotice());
      return;
    }
    const line = guessed ? small(guessedLine(reply.isPublic)) : next ? undefined : COPY.noMatch;
    // Another answer in the lesson moves its check, so the old day may be wrong.
    const finish = intent === "practice" ? undefined : finishButton(ref, bookedCheck);
    const after = movedOn(result, line, finish);
    await deliver(deps, i, reply, after, ...(next ? [next] : []));
    return;
  }

  const { problem } = outcome;
  if (problem.reason === "FAILED") {
    // The buttons come back, and pressing one again is the way to try again.
    if (result) await deliver(deps, i, reply, result, notice(COPY.cardFailed));
    else await deliver(deps, i, reply, cardFailedNotice(intent === "check" ? "check" : "practice"));
    return;
  }
  const why = problemNotice(problem);
  if (!result || (intent === "retry" && NEEDS_FRESH_CARD.has(problem.reason))) {
    await deliver(deps, i, reply, why);
  } else if (problem.reason === "DAILY_LIMIT") {
    await deliver(deps, i, reply, movedOn(result), why);
  } else {
    await deliver(deps, i, reply, result, why);
  }
}

/** `/me`, and "Try again" under it. */
export async function showMe(deps: Deps, i: AnyInteraction): Promise<void> {
  const reply = await begin(deps, i);
  const outcome = await deps.api.me(studentOf(i));
  if (outcome.ok) await deliver(deps, i, reply, mePanel(outcome.data));
  else if (outcome.problem.reason === "FAILED") await deliver(deps, i, reply, meFailedNotice());
  else await deliver(deps, i, reply, problemNotice(outcome.problem));
}

/** A result from the `/me` menu. The list stays, and the result goes underneath. */
export async function openResult(deps: Deps, i: Component): Promise<void> {
  const ref = i.isStringSelectMenu() ? i.values[0] : undefined;
  const reply = await begin(deps, i);
  if (!reply.before || !ref) return;
  const outcome = await deps.api.result(studentOf(i), ref);
  const views = outcome.ok
    ? resultViews(outcome.data.result, reply.format)
    : outcome.problem.reason === "FAILED"
      ? [resultFailedNotice(ref)]
      : [problemNotice(outcome.problem)];
  await deliver(deps, i, reply, reply.before, ...views);
}

/** `/forget`. Nothing is deleted until the student confirms. */
export async function askToForget(deps: Deps, i: AnyInteraction): Promise<void> {
  await deliver(deps, i, await begin(deps, i), forgetQuestion());
}

export async function forget(deps: Deps, i: Component): Promise<void> {
  const reply = await begin(deps, i);
  const outcome = await deps.api.forget(studentOf(i));
  if (outcome.ok) await deliver(deps, i, reply, notice(COPY.forgotten));
  // Never says the records are gone, or still there, without knowing.
  else await deliver(deps, i, reply, forgetFailedNotice());
}

export const keep = (i: Component) => change(i, () => notice(COPY.kept));

/** "See my result" on a closed card. Never grades. */
export async function myResult(deps: Deps, i: Component, ref: string): Promise<void> {
  const reply = await begin(deps, i);
  const outcome = await deps.api.result(studentOf(i), ref);
  if (outcome.ok) {
    const [first, ...rest] = resultViews(outcome.data.result, reply.format);
    await deliver(deps, i, reply, first!, ...rest);
  } else if (outcome.problem.reason === "FAILED") {
    await deliver(deps, i, reply, resultFailedNotice(ref));
  } else {
    await deliver(deps, i, reply, problemNotice(outcome.problem));
  }
}

export const showReportMenu = (i: Component, ref: string) =>
  change(i, (before) => openReport(before, ref));

export const hideReportMenu = (i: Component, ref: string) =>
  change(i, (before) => closeReport(before, ref));

export async function sendReport(deps: Deps, i: Component, ref: string): Promise<void> {
  const type = i.isStringSelectMenu()
    ? REPORT_TYPES.find((value) => value === i.values[0])
    : undefined;
  if (!type) return hideReportMenu(i, ref);
  const reply = await begin(deps, i);
  if (!reply.before) return;
  const outcome = await deps.api.report(studentOf(i), ref, type);
  if (outcome.ok) {
    await deliver(deps, i, reply, reported(reply.before));
  } else {
    const { problem } = outcome;
    const why = problem.reason === "FAILED" ? notice(COPY.reportFailed) : problemNotice(problem);
    await deliver(deps, i, reply, closeReport(reply.before, ref), why);
  }
}

export const finish = (i: Component, extra: string) =>
  change(i, (before) => finished(before, extra));
