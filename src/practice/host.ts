import {
  MessageFlags,
  Routes,
  type APIMessage,
  type MessageContextMenuCommandInteraction,
  type PermissionsString,
} from "discord.js";
import type { Card, Problem } from "../api/contract";
import type { MessageFormat } from "../config";
import { escapeMarkdown } from "../discord/text";
import { formatOf, readView, render, type MessageLike, type View } from "../discord/view";
import { describeError } from "../log";
import {
  cardRefOf,
  closeButton,
  closedCard,
  hostPreview,
  hostPreviewFailed,
  hostSwapNotice,
  noStockNotice,
  notice,
  problemNotice,
  sameQuestion,
  sharedCard,
  withHostNote,
  type PostedMessage,
} from "./cards";
import { COPY, NEEDS_FRESH_CARD, problemText } from "./copy";
import {
  begin,
  change,
  deliver,
  hostOf,
  isGone,
  wasForbidden,
  wasRejected,
  type AnyInteraction,
  type Component,
  type Deps,
} from "./respond";

const NO_MENTIONS = { parse: [] };

const channelName = (i: AnyInteraction, write = (name: string) => name) =>
  i.channel && "name" in i.channel && i.channel.name ? `#${write(i.channel.name)}` : "this channel";

/** The student version ends with private practice, which isn't a host's next step. */
const hostProblem = (problem: Problem) => problemText(problem).replace(/^(\*\*.*?\*\*).*$/s, "$1");

function hostProblemView(problem: Problem): View {
  if (problem.reason === "FAILED") return hostPreviewFailed();
  if (NEEDS_FRESH_CARD.has(problem.reason)) return hostSwapNotice(hostProblem(problem));
  return problemNotice(problem);
}

/** `/challenge`, and "Swap question" on a preview. */
export async function previewChallenge(deps: Deps, i: AnyInteraction): Promise<void> {
  const reply = await begin(deps, i);
  const outcome = await deps.api.previewCard(hostOf(i));
  if (!outcome.ok) {
    await deliver(deps, i, reply, hostProblemView(outcome.problem));
    return;
  }
  const { card } = outcome.data;
  if (!card) {
    await deliver(deps, i, reply, noStockNotice());
    return;
  }
  const view = hostPreview(card, channelName(i));
  const swappedForItself =
    reply.before !== null && sameQuestion(reply.before, readView(render(view, reply.format)));
  await deliver(deps, i, reply, swappedForItself ? withHostNote(view, COPY.onlyQuestion) : view);
}

function missingPermissions(i: Component, format: MessageFormat): string[] {
  const needed: [PermissionsString, string][] = [
    ["ViewChannel", "View Channel"],
    i.channel?.isThread()
      ? ["SendMessagesInThreads", "Send Messages in Threads"]
      : ["SendMessages", "Send Messages"],
    ...(format === "embed"
      ? [["EmbedLinks", "Embed Links"] satisfies [PermissionsString, string]]
      : []),
  ];
  return needed.filter(([flag]) => !i.appPermissions.has(flag)).map(([, name]) => name);
}

/** Posts the public card. The nonce stops a repeat from posting it twice. */
async function sendCard(deps: Deps, i: Component, card: Card): Promise<PostedMessage> {
  const send = async (format: MessageFormat) => {
    const message = (await i.client.rest.post(Routes.channelMessages(i.channelId), {
      body: {
        ...render(sharedCard(card), format),
        allowed_mentions: NO_MENTIONS,
        nonce: card.ref,
        enforce_nonce: true,
      },
    })) as APIMessage;
    return { messageId: message.id, format };
  };
  const { messageFormat } = deps.config;
  try {
    return await send(messageFormat);
  } catch (error) {
    if (messageFormat !== "layout" || !wasRejected(error)) throw error;
    deps.log.warn("layout_rejected", describeError(error));
    return send("embed");
  }
}

/** "Post to #channel". The card opens first, so a fast tap never finds it shut. */
export async function postChallenge(deps: Deps, i: Component, ref: string): Promise<void> {
  const channel = channelName(i, escapeMarkdown);
  const missing = missingPermissions(i, deps.config.messageFormat);
  if (missing.length) {
    deps.note("missing_permission");
    await change(i, (before) => withHostNote(before, COPY.missingPermissions(channel, missing)));
    return;
  }
  const reply = await begin(deps, i);
  if (!reply.before) return;
  const host = hostOf(i);
  const opened = await deps.api.openCard(host, ref);
  if (!opened.ok) {
    const { problem } = opened;
    const note = problem.reason === "FAILED" ? COPY.postFailed : problemText(problem);
    await deliver(
      deps,
      i,
      reply,
      NEEDS_FRESH_CARD.has(problem.reason)
        ? hostProblemView(problem)
        : withHostNote(reply.before, note),
    );
    return;
  }
  // Opening a withdrawn question is refused above, so there is always a card.
  const card = opened.data.card!;

  let message: PostedMessage;
  try {
    message = await sendCard(deps, i, card);
  } catch (error) {
    deps.log.error("post_failed", describeError(error));
    deps.note(wasForbidden(error) ? "missing_permission" : "post_failed");
    const closed = await deps.api.closeCard(host, ref);
    if (!closed.ok) deps.log.error("unposted_card_left_open");
    await deliver(deps, i, reply, hostSwapNotice(COPY.sendFailed(channel)));
    return;
  }
  const attached = await deps.api.attachMessage(host, ref, message.messageId);
  if (!attached.ok) deps.log.warn("attach_failed", { reason: attached.problem.reason });
  await deliver(deps, i, reply, notice(COPY.posted(channel), closeButton(ref, message)));
}

/** "Cancel" on a preview. The host's message goes even if the service is down. */
export async function cancelPreview(deps: Deps, i: Component, ref: string): Promise<void> {
  await i.deferUpdate();
  await i.deleteReply();
  if (ref) await deps.api.closeCard(hostOf(i), ref);
}

/** Closes the card, then swaps the public letters for "See my result". */
async function close(
  deps: Deps,
  i: AnyInteraction,
  ref: string,
  target: PostedMessage,
): Promise<View> {
  const retry = closeButton(ref, target);
  const outcome = await deps.api.closeCard(hostOf(i), ref);
  if (!outcome.ok) {
    const { reason } = outcome.problem;
    return reason === "FAILED"
      ? notice(COPY.closeFailed, retry)
      : notice(hostProblem(outcome.problem), ...(NEEDS_FRESH_CARD.has(reason) ? [] : [retry]));
  }
  const { card } = outcome.data;
  try {
    await i.client.rest.patch(Routes.channelMessage(i.channelId, target.messageId), {
      body: {
        ...render(card ? closedCard(card) : notice(COPY.withdrawnCard), target.format),
        allowed_mentions: NO_MENTIONS,
      },
    });
  } catch (error) {
    // Someone deleted the message, so there is nothing left to change.
    if (!isGone(error)) {
      deps.log.error("close_edit_failed", describeError(error));
      if (wasForbidden(error)) deps.note("missing_permission");
      return notice(COPY.closedNotUpdated(channelName(i, escapeMarkdown)), retry);
    }
  }
  return notice(card ? COPY.closed : COPY.closedWithdrawn);
}

/** "Close card" on the host's own private panel. */
export async function closeFromPanel(
  deps: Deps,
  i: Component,
  ref: string,
  target: PostedMessage,
): Promise<void> {
  const reply = await begin(deps, i);
  await deliver(deps, i, reply, await close(deps, i, ref, target));
}

/**
 * "Close card" in the public message's own menu. The private panel is gone once
 * Discord restarts, so a host needs a way back to it.
 */
export async function closeFromMessage(
  deps: Deps,
  i: MessageContextMenuCommandInteraction<"cached" | "raw">,
): Promise<void> {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const reply = { format: deps.config.messageFormat, before: null, isPublic: false };
  const message: MessageLike & { id: string; author: { id: string } } = i.targetMessage;
  // A student's own question in the channel looks the same, but nobody posted it.
  const isPosted = message.author.id === i.applicationId && !i.targetMessage.interactionMetadata;
  const ref = isPosted ? cardRefOf(readView(message)) : null;
  const view = ref
    ? await close(deps, i, ref, { format: formatOf(message), messageId: message.id })
    : notice(COPY.notACard);
  await deliver(deps, i, reply, view);
}
