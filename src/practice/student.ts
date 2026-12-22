import { REPORT_TYPES, type Letter } from "../api/contract";
import {
  answerFailedNotice,
  answeredCard,
  cardFailedNotice,
  checkingCard,
  checkingNotice,
  closeReport,
  failedCard,
  finished,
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
import { COPY, NEEDS_FRESH_CARD } from "./copy";
import {
  begin,
  change,
  deliver,
  studentOf,
  type AnyInteraction,
  type Component,
  type Deps,
} from "./respond";

/** `/physics`, and "Start a fresh question" on a notice. */
export async function startPractice(deps: Deps, i: AnyInteraction): Promise<void> {
  const reply = await begin(deps, i);
  const outcome = await deps.api.privateCard(studentOf(i));
  if (outcome.ok) {
    const { card } = outcome.data;
    await deliver(deps, i, reply, card ? privateCard(card) : noStockNotice());
  } else if (outcome.problem.reason === "FAILED") {
    await deliver(deps, i, reply, cardFailedNotice());
  } else {
    await deliver(deps, i, reply, problemNotice(outcome.problem));
  }
}

/** A letter on any card, and "Try again", which sends the same letter. */
export async function answer(
  deps: Deps,
  i: Component,
  ref: string,
  letter: Letter,
): Promise<void> {
  const reply = await begin(deps, i, (before) => {
    const card = readCard(before);
    return card ? checkingCard(card, ref, letter) : checkingNotice();
  });
  const card = reply.before && readCard(reply.before);
  const outcome = await deps.api.answer(studentOf(i), ref, letter);

  if (outcome.ok) {
    const { result } = outcome.data;
    if (card && deps.config.privateResult === "below") {
      const [first, ...rest] = resultViews(result, reply.format);
      await deliver(deps, i, reply, answeredCard(card, ref, result.selected), first!, ...rest);
      return;
    }
    const [first, ...rest] = resultViews(result, reply.format, card ?? undefined);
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
    await deliver(deps, i, reply, reported(reply.before, ref));
  } else {
    const { problem } = outcome;
    const why = problem.reason === "FAILED" ? notice(COPY.reportFailed) : problemNotice(problem);
    await deliver(deps, i, reply, closeReport(reply.before, ref), why);
  }
}

export const finish = (i: Component) => change(i, finished);
