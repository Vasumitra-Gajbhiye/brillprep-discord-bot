import assert from "node:assert/strict";
import { test } from "node:test";
import { Collection, Events, Status } from "discord.js";
import { run } from "../src/run";
import { createWorld } from "./support/world";

/** Runs the real client without letting it reach Discord. */
function running(login: () => Promise<string> = () => Promise.resolve("token")) {
  const { client, api, tally, logs, service } = createWorld();
  let failed = false;
  let destroyed = 0;
  let endsWithin: number | undefined;
  client.login = login;
  const destroy = client.destroy.bind(client);
  client.destroy = () => {
    destroyed += 1;
    return destroy();
  };
  const log = {
    info: (event: string) => void logs.push({ level: "info", event, fields: {} }),
    warn: () => {},
    error: (event: string, fields = {}) => void logs.push({ level: "error", event, fields }),
  };
  const stop = run(client, "token", {
    api,
    tally,
    log,
    fail: () => (failed = true),
    endWithin: (ms) => (endsWithin = ms),
  });
  return {
    client,
    service,
    tally,
    logs,
    stop,
    ended: () => ({ failed, destroyed }),
    endsWithin: () => endsWithin,
  };
}
const soon = () => new Promise((resolve) => setTimeout(resolve, 10));

test("a connection Discord won't take back ends the bot, so it is started again", async () => {
  const { client, tally, service, logs, ended } = running();
  tally.add("replies");
  client.emit(Events.ShardDisconnect, { code: 4004 } as never, 0);
  await soon();
  assert.deepEqual(ended(), { failed: true, destroyed: 1 });
  assert.deepEqual(logs, [{ level: "error", event: "disconnected_for_good", fields: { code: 4004 } }]);
  assert.equal(service.totals.size, 1, "what was counted is still sent");
});

test("a drop that Discord recovers from doesn't end it", async () => {
  const { client, stop, ended } = running();
  client.emit(Events.ShardReconnecting, 0);
  await soon();
  assert.deepEqual(ended(), { failed: false, destroyed: 0 });
  await stop();
});

test("a refused login ends it, and an ordinary stop isn't a failure", async () => {
  const refused = running(() => Promise.reject(new Error("bad token")));
  await soon();
  assert.deepEqual(refused.ended(), { failed: true, destroyed: 1 });

  const ordinary = running();
  await ordinary.stop();
  assert.deepEqual(ordinary.ended(), { failed: false, destroyed: 1 });
});

test("stopping never takes longer than Docker allows", async () => {
  const { stop, endsWithin } = running();
  assert.equal(endsWithin(), undefined);
  await stop();
  assert.ok(endsWithin()! < 10_000);
});

test("a minute counts as online only while Discord is connected", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const { client, service, stop } = running();
  // What discord.js keeps for the connection. The client itself stays "ready".
  const shard = { status: Status.Ready };
  Object.assign(client.ws, { status: Status.Ready, shards: new Collection([[0, shard]]) });
  const minutes = async () => {
    t.mock.timers.tick(60_000);
    await soon();
    return [...service.totals.values()][0];
  };
  assert.equal(await minutes(), 1);
  for (const status of [Status.Connecting, Status.Resuming, Status.Disconnected]) {
    shard.status = status;
    assert.equal(await minutes(), 1);
  }
  shard.status = Status.Ready;
  assert.equal(await minutes(), 2);
  await stop();
});
