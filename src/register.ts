import { Events, Routes, type Client, type REST } from "discord.js";
import { commandDefinitions } from "./commands";
import type { Config } from "./config";
import { describeError, type Log } from "./log";

type Commands = ReturnType<typeof commandDefinitions>;

/**
 * Replaces the whole list, in one server or, without `guildId`, for every
 * server. A command that keeps its name keeps its ID, and with it the roles an
 * admin has chosen for it in Integrations.
 */
export async function register(
  rest: REST,
  { appId, guildId, body }: { appId: string; guildId?: string; body: Commands },
): Promise<void> {
  const route = guildId
    ? Routes.applicationGuildCommands(appId, guildId)
    : Routes.applicationCommands(appId);
  await rest.put(route, { body });
}

/**
 * Once connected, registers the commands in each server the bot is in. The
 * commands already there keep working if Discord refuses, so the bot stays up.
 */
export function registerWhenReady(client: Client, which: Config["registerCommands"], log: Log) {
  if (which === "off") return;
  const body = commandDefinitions({ hostedOnly: which === "hosted-only" });
  const registerAll = async ({ rest, application, guilds }: Client<true>) => {
    let servers = 0;
    for (const guildId of guilds.cache.keys()) {
      try {
        await register(rest, { appId: application.id, guildId, body });
        servers += 1;
      } catch (error) {
        log.error("commands_not_registered", describeError(error));
      }
    }
    log.info("commands_registered", { servers });
  };
  client.once(Events.ClientReady, (ready) => void registerAll(ready));
}
