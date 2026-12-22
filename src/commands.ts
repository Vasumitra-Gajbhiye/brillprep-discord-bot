import {
  ApplicationCommandType,
  ApplicationIntegrationType,
  ContextMenuCommandBuilder,
  InteractionContextType,
  PermissionFlagsBits,
  SlashCommandBuilder,
} from "discord.js";

export const PHYSICS = "physics";
export const CHALLENGE = "challenge";
export const CLOSE_CARD = "Close card";

const inServers = [InteractionContextType.Guild] as const;
const installed = [ApplicationIntegrationType.GuildInstall] as const;

/**
 * Host commands start visible only to people who manage the server. An admin
 * can show them to a host role in Server Settings, under Integrations. The
 * service decides who may use them either way.
 */
export function commandDefinitions({ hostedOnly = false } = {}) {
  const physics = new SlashCommandBuilder()
    .setName(PHYSICS)
    .setDescription("One practice question, private to you")
    .setContexts(...inServers)
    .setIntegrationTypes(...installed);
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
  return [...(hostedOnly ? [] : [physics]), challenge, closeCard].map((command) =>
    command.toJSON(),
  );
}
