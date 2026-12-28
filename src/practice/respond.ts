/**
 * Sending views to Discord. `/physics` and what follows from it is public.
 * Everything else is private to one person.
 */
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
import { parseId } from "../discord/ids";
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

const isPrivate = (i: Component) => hasFlag(i.message, MessageFlags.Ephemeral);

/**
 * Who started this question. Discord puts them on every message that answers an
 * interaction, follow-ups too, so this survives a restart. Nobody owns a card a
 * host posted, which isn't an answer to anyone, or a button we didn't write.
 */
const ownerOf = (i: Component) =>
  parseId(i.customId) ? i.message.interactionMetadata?.user.id : undefined;

/** Their own message, public or private. Only this kind is changed by a click. */
export const isOwn = (i: Component) => isPrivate(i) || ownerOf(i) === i.user.id;

export const isSomeoneElses = (i: Component) => !isOwn(i) && ownerOf(i) !== undefined;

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

type Waiting = {
  /** What their own message shows until the answer comes. */
  waiting: (before: View) => View;
  /** Whether everyone in the channel sees a new reply. */
  isPublic: boolean;
};

/** Where this interaction's answer goes, once Discord has been told to wait. */
export type Reply = {
  format: MessageFormat;
  /** Their own message that was clicked, or null when the reply is new. */
  before: View | null;
  /** Fixed by Discord from the first reply. No edit can change it. */
  isPublic: boolean;
};

/**
 * Tells Discord within its three seconds that we have the click. A student's
 * own message is changed in place and stays as public or private as it was.
 * Anything else gets a new reply, private unless `isPublic`, so nobody changes
 * a card that isn't theirs.
 */
export async function begin(
  deps: Deps,
  i: AnyInteraction,
  { waiting = locked, isPublic = false }: Partial<Waiting> = {},
): Promise<Reply> {
  if (!i.isMessageComponent() || !isOwn(i)) {
    await i.deferReply(isPublic ? {} : { flags: MessageFlags.Ephemeral });
    return { format: deps.config.messageFormat, before: null, isPublic };
  }
  const message: MessageLike = i.message;
  const reply = {
    format: formatOf(message),
    before: readView(message),
    isPublic: !isPrivate(i),
  };
  await i.update({ ...render(waiting(reply.before), reply.format), allowedMentions: NO_MENTIONS });
  return reply;
}

/** Changes their own message in one step, with no service call to wait for. */
export async function change(i: Component, next: (before: View) => View): Promise<void> {
  if (!isOwn(i)) throw new Error("Only their own message can be changed by a click");
  const message: MessageLike = i.message;
  await i.update({
    ...render(next(readView(message)), formatOf(message)),
    allowedMentions: NO_MENTIONS,
  });
}

async function followUp(
  i: AnyInteraction,
  view: View,
  { format, isPublic }: Pick<Reply, "format" | "isPublic">,
  log: Log,
): Promise<void> {
  const send = (as: MessageFormat) => {
    const { flags = 0, ...payload } = render(view, as);
    return i.followUp({
      ...payload,
      flags: isPublic ? flags : flags | MessageFlags.Ephemeral,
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

/** Tells only the person who pressed, wherever the rest of the reply went. */
export async function tellPrivately(
  i: AnyInteraction,
  view: View,
  format: MessageFormat,
  log: Log,
): Promise<void> {
  // While a public reply is still "thinking", Discord would put a follow-up
  // there, for everyone to see. So that reply goes first.
  if (i.deferred && !i.replied && i.ephemeral === false) {
    await i.deleteReply().catch((error: unknown) => {
      if (!isGone(error)) throw error;
    });
  }
  await followUp(i, view, { format, isPublic: false }, log);
}

/**
 * Puts the first view where the reply belongs and any others underneath it. A
 * view for one person never goes on a public message, which stays as it was.
 */
export async function deliver(
  deps: Deps,
  i: AnyInteraction,
  reply: Reply,
  ...[first, ...rest]: [View, ...View[]]
): Promise<void> {
  const edit = (format: MessageFormat) =>
    i.editReply({ ...render(first, format), allowedMentions: NO_MENTIONS });
  if (first.onlyForThem && reply.isPublic) {
    if (reply.before) await deliver(deps, i, reply, reply.before, first);
    else await tellPrivately(i, first, reply.format, deps.log);
    return;
  }
  try {
    await edit(reply.format);
  } catch (error) {
    if (reply.format !== "layout" || !wasRejected(error)) throw error;
    deps.log.warn("layout_rejected", describeError(error));
    // A layout message can't become an embed, so that one goes underneath.
    if (reply.before) await followUp(i, first, { ...reply, format: "embed" }, deps.log);
    else await edit("embed");
  }
  for (const view of rest) {
    const isPublic = reply.isPublic && !view.onlyForThem;
    await followUp(i, view, { ...reply, isPublic }, deps.log);
  }
}
