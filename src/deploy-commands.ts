/**
 * Registers the slash commands. Never runs as part of starting the bot.
 *
 *   npm run commands:register -- --guild <server id>   one server, at once
 *   npm run commands:register -- --global              every server
 *   add --hosted-only to leave out /physics
 */
import { parseArgs } from "node:util";
import { REST, Routes } from "discord.js";
import dotenv from "dotenv";
import { commandDefinitions } from "./commands";
import { required } from "./config";
import { describeError } from "./log";

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      guild: { type: "string" },
      global: { type: "boolean", default: false },
      "hosted-only": { type: "boolean", default: false },
    },
  });
  if (values.global === (values.guild !== undefined)) {
    throw new Error("Say where to register: --guild <server id> or --global");
  }
  dotenv.config({ quiet: true });
  const clientId = required(process.env, "CLIENT_ID");
  const rest = new REST().setToken(required(process.env, "DISCORD_TOKEN"));
  const body = commandDefinitions({ hostedOnly: values["hosted-only"] });
  await rest.put(
    values.guild
      ? Routes.applicationGuildCommands(clientId, values.guild)
      : Routes.applicationCommands(clientId),
    { body },
  );
  console.log(`Registered: ${body.map(({ name }) => name).join(", ")}`);
}

main().catch((error: unknown) => {
  const { code, status } = describeError(error);
  // A Discord error's own message can include the request, so show its codes.
  console.error(status ? `Discord refused: ${status} ${code}` : (error as Error).message);
  process.exitCode = 1;
});
