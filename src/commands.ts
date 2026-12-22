import {
  ApplicationCommandType,
  ApplicationIntegrationType,
  ContextMenuCommandBuilder,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";

export const PHYSICS = "physics";
export const ME = "me";
export const FORGET = "forget";
export const CHALLENGE = "challenge";
export const CLOSE_CARD = "Close card";

const inServers = [InteractionContextType.Guild] as const;
const installed = [ApplicationIntegrationType.GuildInstall] as const;

/** Anyone in the server may use this one, and only they see the reply. */
const forStudents = (name: string, description: string) =>
  new SlashCommandBuilder()
    .setName(name)
    .setDescription(description)
    .setContexts(...inServers)
    .setIntegrationTypes(...installed);

/**
 * Host commands start visible only to people who manage the server. An admin
 * can show them to a host role in Server Settings, under Integrations. The
 * service decides who may use them either way.
 *
 * `/me` and `/forget` are always there. Without `/physics` they are how a
 * student finds a check that is ready, and how they delete their records.
 */
export function commandDefinitions({ hostedOnly = false } = {}) {
  const physics = forStudents(PHYSICS, "One practice question, private to you");
  const me = forStudents(ME, "Your allowance, results and any check that's ready");
  const forget = forStudents(FORGET, "Delete your practice records");
  const challenge = new SlashCommandBuilder()
    .setName(CHALLENGE)
    .setDescription("Preview a question, then post it in this channel")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(...inServers)
    .setIntegrationTypes(...installed);
  const closeCard = new ContextMenuCommandBuilder()
    .setName(CLOSE_CARD)
    .setType(ApplicationCommandType.Message)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(...inServers)
    .setIntegrationTypes(...installed);
  return [...(hostedOnly ? [] : [physics]), me, forget, challenge, closeCard].map((command) =>
    command.toJSON(),
  );
}
