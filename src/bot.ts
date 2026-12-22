import {
  Client,
  Events,
  GatewayIntentBits,
  MessageFlags,
  type ClientOptions,
  type Interaction,
} from "discord.js";
import { LETTERS } from "./api/contract";
import { CHALLENGE, CLOSE_CARD, FORGET, ME, PHYSICS } from "./commands";
import { parseId } from "./discord/ids";
import { render } from "./discord/view";
import { describeError } from "./log";
import { closeTarget, expiredNotice, problemNotice } from "./practice/cards";
import {
  cancelPreview,
  closeFromMessage,
  closeFromPanel,
  postChallenge,
  previewChallenge,
} from "./practice/host";
import {
  begin,
  deliver,
  followUp,
  isGone,
  isPrivate,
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
 * One click at a time on a private message, so a double tap can't redraw it
 * twice. Two taps on a public card are two students' or one student's own
 * replies, and the service keeps the first answer.
 */
async function oneAtATime(busy: Set<string>, i: Component, run: () => Promise<void>) {
  if (!isPrivate(i)) return run();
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
    } else if (i.isMessageContextMenuCommand()) {
      if (i.commandName === CLOSE_CARD) await closeFromMessage(deps, i);
    } else if (i.isButton() || i.isStringSelectMenu()) {
      await oneAtATime(busy, i, () => handleComponent(deps, i));
    }
  } catch (error) {
    // Nobody is waiting on a message that has gone. A saved answer is still saved.
    if (isGone(error)) return;
    deps.log.error("interaction_failed", describeError(error));
    // Discord has shown "thinking" or a locked card. Don't leave it at that.
    if ((i.deferred || i.replied) && !i.isUserContextMenuCommand()) {
      const view = problemNotice({ reason: "UNAVAILABLE" });
      await followUp(i as Component, view, deps.config.messageFormat, deps.log);
    }
  }
}

export function createBot(deps: Deps, options: Partial<ClientOptions> = {}): Client {
  const busy = new Set<string>();
  const client = new Client({
    ...options,
    intents: [GatewayIntentBits.Guilds],
    allowedMentions: { parse: [] },
  });
  // Without this listener one failed reply would stop the whole bot.
  client.on(Events.Error, (error) => deps.log.error("discord_error", describeError(error)));
  client.on(Events.InteractionCreate, (interaction) => {
    handle(deps, busy, interaction).catch((error: unknown) =>
      deps.log.error("reply_failed", describeError(error)),
    );
  });
  return client;
}
