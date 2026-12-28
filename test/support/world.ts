import { PermissionFlagsBits } from "discord.js";
import { createPracticeApi } from "../../src/api/client";
import { createBot } from "../../src/bot";
import type { Config } from "../../src/config";
import type { Log } from "../../src/log";
import { createTally } from "../../src/totals";
import { FakeDiscord, HOST_ROLE } from "./fake-discord";
import { FakeService } from "./fake-service";

export type LogLine = { level: string; event: string; fields: object };

/** The real bot between a fake Discord and a fake service. */
export function createWorld(
  config: Partial<Config> = {},
  { cached = true }: { cached?: boolean } = {},
) {
  const discord = new FakeDiscord();
  const service = new FakeService();
  const logs: LogLine[] = [];
  const write =
    (level: string) =>
    (event: string, fields = {}) =>
      void logs.push({ level, event, fields });
  const log: Log = { info: write("info"), warn: write("warn"), error: write("error") };
  const api = createPracticeApi({
    apiUrl: "https://service.test",
    serviceKey: "synthetic-service-key",
    log,
    fetch: (url, init) => discord.track(service.fetch(url, init)),
    sleep: service.sleep,
  });
  const clock = { now: Date.parse("2030-01-07T15:00:00Z") };
  const tally = createTally({ now: () => clock.now });
  const deps = {
    api,
    config: { messageFormat: "layout", privateResult: "replace", ...config } as const,
    log,
    tally,
  };
  /** Another copy of the bot, or the same one after a restart. */
  const start = ({ alongside = false } = {}) => {
    const client = createBot(deps, { rest: { makeRequest: discord.makeRequest, retries: 0 } });
    discord.connect(client, { cached, alongside });
    return client;
  };
  const client = start();

  /** What has been counted today, once it reaches the service. */
  const totals = async () => {
    await tally.send(api);
    return Object.fromEntries(
      [...service.totals].map(([key, count]) => [key.split(" ")[2]!, count]),
    );
  };

  const maya = discord.person("100000000000000001");
  const leo = discord.person("100000000000000002");
  const sam = discord.person("100000000000000003", {
    roles: [HOST_ROLE],
    permissions: PermissionFlagsBits.ManageGuild,
  });

  /** The host previews and posts. Returns the public card. */
  const post = async () => {
    const preview = await sam.command("challenge");
    await sam.press(preview, `Post to #physics-p1`);
    return discord.messages.findLast(({ startedBy }) => startedBy === null)!;
  };
  return { discord, service, logs, client, start, api, tally, clock, totals, maya, leo, sam, post };
}

export type World = ReturnType<typeof createWorld>;
