import assert from "node:assert/strict";
import { test } from "node:test";
import { Events } from "discord.js";
import { loadConfig, type Config } from "../src/config";
import { registerWhenReady } from "../src/register";
import { APP, GUILD } from "./support/fake-discord";
import { createWorld } from "./support/world";

const OTHER = "200000000000000002";
const ALL = ["physics", "me", "forget", "challenge", "Close card", "daily-limit"];

/** Connects a bot that is in two servers. */
async function started(which: Config["registerCommands"], refuse?: { guild: string }) {
  const { client, discord, logs } = createWorld();
  const guilds = client.guilds as unknown as { _add(data: object): void };
  guilds._add({ id: OTHER, name: "Another server", channels: [], roles: [] });
  Object.assign(client, { application: { id: APP } });
  if (refuse) discord.fail = ({ path }) => (path.includes(refuse.guild) ? 403 : undefined);
  const write = (level: string) => (event: string, fields = {}) =>
    void logs.push({ level, event, fields });
  registerWhenReady(client, which, {
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
  });
  assert.equal(discord.calls.length, 0, "nothing is sent before Discord is ready");
  client.emit(Events.ClientReady, client as never);
  await discord.idle();
  return { discord, logs };
}

test("starting registers every command in each server the bot is in", async () => {
  const { discord, logs } = await started("all");
  assert.deepEqual(Object.fromEntries(discord.commands), { [GUILD]: ALL, [OTHER]: ALL });
  assert.deepEqual(logs, [{ level: "info", event: "commands_registered", fields: { servers: 2 } }]);
});

test("hosted only leaves out /physics", async () => {
  const { discord } = await started("hosted-only");
  assert.deepEqual(discord.commands.get(GUILD), ALL.slice(1));
});

test("off sends nothing", async () => {
  const { discord, logs } = await started("off");
  assert.deepEqual(discord.calls, []);
  assert.deepEqual(logs, []);
});

test("a server that refuses doesn't stop the others, and the log has no IDs", async () => {
  const { discord, logs } = await started("all", { guild: GUILD });
  assert.deepEqual([...discord.commands.keys()], [OTHER]);
  assert.deepEqual(
    logs.map(({ level, event }) => [level, event]),
    [
      ["error", "commands_not_registered"],
      ["info", "commands_registered"],
    ],
  );
  assert.deepEqual(logs[1]!.fields, { servers: 1 });
  assert.equal((logs[0]!.fields as { status: number }).status, 403);
  assert.doesNotMatch(JSON.stringify(logs), new RegExp(`${GUILD}|${APP}`));
});

test("a bot started outside the container leaves the live commands alone", () => {
  const env = {
    DISCORD_TOKEN: "token",
    BRILLPREP_API_URL: "https://service.test",
    DISCORD_SERVICE_KEY: "key",
  };
  assert.equal(loadConfig(env).registerCommands, "off");
  assert.equal(loadConfig({ ...env, REGISTER_COMMANDS: "all" }).registerCommands, "all");
  assert.throws(() => loadConfig({ ...env, REGISTER_COMMANDS: "yes" }), /REGISTER_COMMANDS/);
});
