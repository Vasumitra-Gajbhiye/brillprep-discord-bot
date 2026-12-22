import { Events, Status, type Client } from "discord.js";
import type { PracticeApi } from "./api/client";
import { describeError, type Log } from "./log";
import { sendEveryMinute, type Tally } from "./totals";

type Deps = {
  api: Pick<PracticeApi, "totals">;
  tally: Tally;
  log: Log;
  /** Marks the process as failed, so whatever runs it starts it again. */
  fail: () => void;
  /** Ends the process if it is still there after `ms`. */
  endWithin: (ms: number) => void;
};

/** Docker kills a container 10 seconds after asking it to stop. */
const STOP_MS = 8_000;

/** `client.isReady()` stays true after the first connection, even once it drops. */
const isOnline = ({ ws }: Client) => ws.shards.some(({ status }) => status === Status.Ready);

/** Connects the bot, and returns how to stop it. */
export function run(client: Client, token: string, { api, tally, log, fail, endWithin }: Deps) {
  const totals = sendEveryMinute(tally, { api, isOnline: () => isOnline(client) });

  /**
   * Replies already under way finish by themselves, and nothing new arrives.
   * One that Discord is holding back can't keep the next copy from starting.
   */
  const stop = async (): Promise<void> => {
    endWithin(STOP_MS);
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
