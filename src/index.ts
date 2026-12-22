import dotenv from "dotenv";
import { createPracticeApi } from "./api/client";
import { createBot } from "./bot";
import { loadConfig } from "./config";
import { consoleLog as log } from "./log";
import { run } from "./run";
import { createTally } from "./totals";

dotenv.config({ quiet: true });

const config = loadConfig(process.env);
const api = createPracticeApi({ ...config, log });
const tally = createTally();
const stop = run(createBot({ api, config, log, tally }), config.discordToken, {
  api,
  tally,
  log,
  fail: () => (process.exitCode = 1),
  endWithin: (ms) => void setTimeout(() => process.exit(), ms).unref(),
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void stop());
}
