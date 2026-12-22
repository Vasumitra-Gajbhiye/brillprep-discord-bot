import dotenv from "dotenv";
import { Events } from "discord.js";
import { createPracticeApi } from "./api/client";
import { createBot } from "./bot";
import { loadConfig } from "./config";
import { consoleLog as log, describeError } from "./log";

dotenv.config({ quiet: true });

const config = loadConfig(process.env);
const client = createBot({ api: createPracticeApi({ ...config, log }), config, log });

client.once(Events.ClientReady, () => log.info("ready"));
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void client.destroy());
}
client.login(config.discordToken).catch((error: unknown) => {
  log.error("login_failed", describeError(error));
  process.exitCode = 1;
});
