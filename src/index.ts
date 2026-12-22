import dotenv from "dotenv";
import { Events } from "discord.js";
import { createPracticeApi } from "./api/client";
import { createBot } from "./bot";
import { loadConfig } from "./config";
import { consoleLog as log, describeError } from "./log";
import { createTally, sendEveryMinute } from "./totals";

dotenv.config({ quiet: true });

const config = loadConfig(process.env);
const api = createPracticeApi({ ...config, log });
const tally = createTally();
const client = createBot({ api, config, log, tally });
const totals = sendEveryMinute(tally, { api, isOnline: () => client.isReady(), log });

/** Replies already under way finish by themselves. Nothing new arrives. */
async function stop(): Promise<void> {
  await client.destroy();
  await totals.stop();
}

client.once(Events.ClientReady, () => log.info("ready"));
// Discord won't let this connection back, for example after a token reset.
// Staying up would look healthy while nobody gets an answer.
client.once(Events.ShardDisconnect, ({ code }) => {
  log.error("disconnected_for_good", { code });
  process.exitCode = 1;
  void stop();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void stop());
}
client.login(config.discordToken).catch((error: unknown) => {
  log.error("login_failed", describeError(error));
  process.exitCode = 1;
  void stop();
});
