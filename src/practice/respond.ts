/** Sending views to Discord. Every reply here is private to one person. */
import {
  DiscordAPIError,
  MessageFlags,
  RESTJSONErrorCodes,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type MessageContextMenuCommandInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import type { Host, PracticeApi, Student } from "../api/client";
import type { Config, MessageFormat } from "../config";
import {
  formatOf,
  hasFlag,
  locked,
  readView,
  render,
  type MessageLike,
  type View,
} from "../discord/view";
import { describeError, type Log } from "../log";
import type { Total } from "../totals";

export type Component =
  | ButtonInteraction<"cached" | "raw">
  | StringSelectMenuInteraction<"cached" | "raw">;
export type Command =
  | ChatInputCommandInteraction<"cached" | "raw">
  | MessageContextMenuCommandInteraction<"cached" | "raw">;
export type AnyInteraction = Component | Command;

export type Deps = {
  api: PracticeApi;
  config: Pick<Config, "messageFormat" | "privateResult">;
  log: Log;
  /** Counts something about this reply, once however often it happens. */
  note: (total: Total) => void;
};

const NO_MENTIONS = { parse: [] };

export const studentOf = (i: AnyInteraction): Student => ({
  interactionId: i.id,
  actor: { discordUserId: i.user.id },
  scope: { guildId: i.guildId, channelId: i.channelId },
});

export function hostOf(i: AnyInteraction): Host {
  const { roles } = i.member;
  const roleIds = Array.isArray(roles) ? roles : [...roles.cache.keys()];
  return {
    ...studentOf(i),
    actor: {
      discordUserId: i.user.id,
      // Discord counts the server itself as a role everyone has.
      roleIds: roleIds.filter((id) => id !== i.guildId),
      canManageGuild: i.memberPermissions.has("ManageGuild"),
    },
  };
}

export const isPrivate = (i: Component) => hasFlag(i.message, MessageFlags.Ephemeral);

/** Discord read the request and refused it, so sending it again won't help. */
export const wasRejected = (error: unknown) =>
  error instanceof DiscordAPIError && error.status === 400;

/** The message was dismissed or deleted before we could change it. */
export const isGone = (error: unknown) =>
  error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage;

/** Discord says the bot may not do this here. */
export const wasForbidden = (error: unknown) =>
  error instanceof DiscordAPIError && error.status === 403;

/** Another copy of the bot took this click, as one does for a moment in a restart. */
export const isTaken = (error: unknown) =>
  error instanceof DiscordAPIError &&
  error.code === RESTJSONErrorCodes.InteractionHasAlreadyBeenAcknowledged;

/** Where this interaction's answer goes, once Discord has been told to wait. */
export type Reply = {
  format: MessageFormat;
  /** The private message that was clicked, or null when the reply is new. */
  before: View | null;
};

/**
 * Tells Discord within its three seconds that we have the click. A private
 * message is changed in place. Anything else gets a new private reply, so a
 * student never changes a public message.
 */
export async function begin(
  deps: Deps,
  i: AnyInteraction,
  waiting: (before: View) => View = locked,
): Promise<Reply> {
  if (!i.isMessageComponent() || !isPrivate(i)) {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    return { format: deps.config.messageFormat, before: null };
  }
  const message: MessageLike = i.message;
  const reply = { format: formatOf(message), before: readView(message) };
  await i.update({ ...render(waiting(reply.before), reply.format), allowedMentions: NO_MENTIONS });
  return reply;
}

/** Changes a private message in one step, with no service call to wait for. */
export async function change(i: Component, next: (before: View) => View): Promise<void> {
  if (!isPrivate(i)) throw new Error("Only a private message can be changed by a click");
  const message: MessageLike = i.message;
  await i.update({
    ...render(next(readView(message)), formatOf(message)),
    allowedMentions: NO_MENTIONS,
  });
}

export async function followUp(
  i: AnyInteraction,
  view: View,
  format: MessageFormat,
  log: Log,
): Promise<void> {
  const send = (as: MessageFormat) => {
    const { flags = 0, ...payload } = render(view, as);
    return i.followUp({
      ...payload,
      flags: flags | MessageFlags.Ephemeral,
      allowedMentions: NO_MENTIONS,
    });
  };
  try {
    await send(format);
  } catch (error) {
    if (format !== "layout" || !wasRejected(error)) throw error;
    log.warn("layout_rejected", describeError(error));
    await send("embed");
  }
}

/** Puts the first view where the reply belongs and any others underneath it. */
export async function deliver(
  deps: Deps,
  i: AnyInteraction,
  reply: Reply,
  ...[first, ...rest]: [View, ...View[]]
): Promise<void> {
  const edit = (format: MessageFormat) =>
    i.editReply({ ...render(first, format), allowedMentions: NO_MENTIONS });
  try {
    await edit(reply.format);
  } catch (error) {
    if (reply.format !== "layout" || !wasRejected(error)) throw error;
    deps.log.warn("layout_rejected", describeError(error));
    // A layout message can't become an embed, so that one goes underneath.
    if (reply.before) await followUp(i, first, "embed", deps.log);
    else await edit("embed");
  }
  for (const view of rest) await followUp(i, view, reply.format, deps.log);
}
