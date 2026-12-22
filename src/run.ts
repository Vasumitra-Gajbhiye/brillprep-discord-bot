import { Events, type Client } from "discord.js";
import type { PracticeApi } from "./api/client";
import { describeError, type Log } from "./log";
import { sendEveryMinute, type Tally } from "./totals";

type Deps = {
  api: Pick<PracticeApi, "totals">;
  tally: Tally;
  log: Log;
  /** Marks the process as failed, so whatever runs it starts it again. */
  fail: () => void;
};

/** Connects the bot, and returns how to stop it. */
export function run(client: Client, token: string, { api, tally, log, fail }: Deps) {
  const totals = sendEveryMinute(tally, { api, isOnline: () => client.isReady() });

  /** Replies already under way finish by themselves. Nothing new arrives. */
  const stop = async (): Promise<void> => {
    await client.destroy();
    await totals.stop();
  };

  client.once(Events.ClientReady, () => log.info("ready"));
  // Discord won't take this connection back, for example after a token reset.
  // Staying up would look healthy while nobody gets an answer.
  client.once(Events.ShardDisconnect, ({ code }) => {
    log.error("disconnected_for_good", { code });
    fail();
    void stop();
  });
  client.login(token).catch((error: unknown) => {
    log.error("login_failed", describeError(error));
    fail();
    void stop();
  });
  return stop;
}
