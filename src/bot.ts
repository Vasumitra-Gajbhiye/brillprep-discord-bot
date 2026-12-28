import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  RESTEvents,
  type ClientOptions,
  type Interaction,
  type RateLimitData,
} from "discord.js";
import { LETTERS } from "./api/contract";
import { CHALLENGE, CLOSE_CARD, DAILY_LIMIT, FORGET, ME, PHYSICS } from "./commands";
import { parseId } from "./discord/ids";
import { render } from "./discord/view";
import { describeError } from "./log";
import { closeTarget, expiredNotice, problemNotice, someoneElsesNotice } from "./practice/cards";
import {
  cancelPreview,
  closeFromMessage,
  closeFromPanel,
  postChallenge,
  previewChallenge,
} from "./practice/host";
import { setDailyLimit } from "./practice/settings";
import {
  begin,
  deliver,
  isGone,
  isOwn,
  isSomeoneElses,
  isTaken,
  tellPrivately,
  type Component,
  type Deps,
} from "./practice/respond";
import {
  answer,
  askToForget,
  finish,
  forget,
  hideReportMenu,
  keep,
  moveOn,
  myResult,
  openResult,
  sendReport,
  showMe,
  showReportMenu,
  startPractice,
} from "./practice/student";
import { SLOW_MS, watched, type Tally, type Total } from "./totals";

async function handleComponent(deps: Deps, i: Component): Promise<void> {
  const id = parseId(i.customId);
  const letter = LETTERS.find((value) => value === id?.extra);
  switch (id?.verb) {
    case "answer":
    case "tryAgain":
      if (letter) return answer(deps, i, id.ref, letter);
      break;
    case "myResult":
      return myResult(deps, i, id.ref);
    case "report":
      return showReportMenu(i, id.ref);
    case "reportCancel":
      return hideReportMenu(i, id.ref);
    case "reportPick":
      return sendReport(deps, i, id.ref);
    case "finish":
      return finish(i, id.extra);
    case "fresh":
      return startPractice(deps, i);
    case "retry":
      return moveOn(deps, i, id.ref, { intent: "retry", cardRef: id.ref });
    case "guessed":
      return moveOn(deps, i, id.ref, { intent: "retry", cardRef: id.ref, guessed: true });
    case "check":
    case "practice":
      return moveOn(deps, i, id.ref, { intent: id.verb });
    case "me":
      return showMe(deps, i);
    case "openResult":
      return openResult(deps, i);
    case "forget":
      return forget(deps, i);
    case "keep":
      return keep(i);
    case "hostPost":
      return postChallenge(deps, i, id.ref);
    case "hostSwap":
      return previewChallenge(deps, i);
    case "hostCancel":
      return cancelPreview(deps, i, id.ref);
    case "hostClose": {
      const target = closeTarget(id.extra);
      if (target) return closeFromPanel(deps, i, id.ref, target);
      break;
    }
  }
  // A button from an older version of the bot.
  await deliver(deps, i, await begin(deps, i), expiredNotice());
}

/**
 * One click at a time on a student's own message, so a double tap can't redraw
 * it twice. Two taps on a posted card are two students' or one student's own
 * replies, and the service keeps the first answer.
 */
async function oneAtATime(busy: Set<string>, i: Component, run: () => Promise<void>) {
  if (!isOwn(i)) return run();
  if (busy.has(i.message.id)) {
    await i.deferUpdate();
    return;
  }
  busy.add(i.message.id);
  try {
    await run();
  } finally {
    busy.delete(i.message.id);
  }
}

/** Runs one click or command, and adds what happened to the day's totals once. */
async function counted(
  { tally, ...deps }: BotDeps,
  run: (deps: Deps) => Promise<void>,
): Promise<void> {
  const seen = new Set<Total>();
  const note = (total: Total) => void seen.add(total);
  const started = tally.now();
  try {
    await run({ ...deps, note, api: watched(deps.api, note) });
  } finally {
    if (seen.size && tally.now() - started > SLOW_MS) note("slow_replies");
    if (seen.has("failed_replies")) note("replies");
    for (const total of seen) tally.add(total);
  }
}

async function handle(deps: Deps, busy: Set<string>, i: Interaction): Promise<void> {
  if (i.isAutocomplete() || i.isModalSubmit()) return;
  if (!i.inGuild()) {
    const { flags = 0, ...payload } = render(
      problemNotice({ reason: "SCOPE_NOT_ALLOWED" }),
      deps.config.messageFormat,
    );
    await i.reply({ ...payload, flags: flags | MessageFlags.Ephemeral });
    return;
  }
  try {
    if (i.isChatInputCommand()) {
      if (i.commandName === PHYSICS) await startPractice(deps, i);
      else if (i.commandName === ME) await showMe(deps, i);
      else if (i.commandName === FORGET) await askToForget(deps, i);
      else if (i.commandName === CHALLENGE) await previewChallenge(deps, i);
      else if (i.commandName === DAILY_LIMIT) await setDailyLimit(deps, i);
    } else if (i.isMessageContextMenuCommand()) {
      if (i.commandName === CLOSE_CARD) await closeFromMessage(deps, i);
    } else if (i.isButton() || i.isStringSelectMenu()) {
      // Before anything else, so their press can't answer, use up or hold up a thing.
      if (isSomeoneElses(i)) await deliver(deps, i, await begin(deps, i), someoneElsesNotice());
      else await oneAtATime(busy, i, () => handleComponent(deps, i));
    }
  } catch (error) {
    // Nobody is waiting on a message that has gone. A saved answer is still saved.
    if (isGone(error)) return;
    if (isTaken(error)) {
      deps.log.warn("another_copy_answered");
      return;
    }
    deps.note("failed_replies");
    deps.log.error("interaction_failed", describeError(error));
    // Discord has shown "thinking" or a locked card. Don't leave it at that.
    if ((i.deferred || i.replied) && !i.isUserContextMenuCommand()) {
      const view = problemNotice({ reason: "UNAVAILABLE" });
      await tellPrivately(i as Component, view, deps.config.messageFormat, deps.log);
    }
  }
}

/**
 * discord.js holds everything to 50 a second by default. Discord's own limit
 * leaves out replies to interactions, public or private, which are nearly all
 * the bot sends, so that would only keep students in a busy channel waiting.
 * discord.js still keeps to the limits Discord sends back for each route.
 */
const REQUESTS_PER_SECOND = 500;

/**
 * Discord can hold a channel for minutes. A question that turned up after the
 * host had given up would be a surprise, so posting fails instead and says so.
 * A student's reply, public or private, has a route of its own and keeps
 * waiting, because it can still arrive.
 */
const POST_WAIT_MS = 10_000;
export const giveUpPosting = ({ route, retryAfter }: RateLimitData) =>
  route.startsWith("/channels/") && retryAfter > POST_WAIT_MS;

export type BotDeps = Omit<Deps, "note"> & { tally: Tally };

export function createBot(deps: BotDeps, options: Partial<ClientOptions> = {}): Client {
  const busy = new Set<string>();
  const client = new Client({
    ...options,
    rest: {
      rejectOnRateLimit: giveUpPosting,
      globalRequestsPerSecond: REQUESTS_PER_SECOND,
      ...options.rest,
    },
    intents: [GatewayIntentBits.Guilds],
    allowedMentions: { parse: [] },
  });
  // Without this listener one failed reply would stop the whole bot.
  client.on(Events.Error, (error) => deps.log.error("discord_error", describeError(error)));
  client.rest.on(RESTEvents.Response, (_request, response) => {
    if (response.status === 429) deps.tally.add("discord_waits");
  });
  client.on(Events.InteractionCreate, (interaction) => {
    counted(deps, (mine) => handle(mine, busy, interaction)).catch((error: unknown) =>
      deps.log.error("reply_failed", describeError(error)),
    );
  });
  return client;
}
