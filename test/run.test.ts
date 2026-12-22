import assert from "node:assert/strict";
import { test } from "node:test";
import { Events } from "discord.js";
import { run } from "../src/run";
import { createWorld } from "./support/world";

/** Runs the real client without letting it reach Discord. */
function running(login: () => Promise<string> = () => Promise.resolve("token")) {
  const { client, api, tally, logs, service } = createWorld();
  let failed = false;
  let destroyed = 0;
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
  const stop = run(client, "token", { api, tally, log, fail: () => (failed = true) });
  return {
    client,
    service,
    tally,
    logs,
    stop,
    ended: () => ({ failed, destroyed }),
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
