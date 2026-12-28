import assert from "node:assert/strict";
import { test } from "node:test";
import { ApplicationCommandOptionType, PermissionFlagsBits } from "discord.js";
import { createPracticeApi } from "../src/api/client";
import { createBot } from "../src/bot";
import { commandDefinitions } from "../src/commands";
import { FakeDiscord, HOST_ROLE, wordsOn, type Person } from "./support/fake-discord";
import { FakeService, limitChange } from "./support/fake-service";
import { createWorld } from "./support/world";

const setTo = (person: Person, questions: number) =>
  person.command("daily-limit", { values: { questions } });

/** What the website sends for an address it doesn't have. */
const NO_SUCH_PAGE = () => new Response("<!DOCTYPE html><h1>404</h1>", { status: 404 });

test("an admin raises the limit, then lowers it, and reads both numbers", async () => {
  const { service, sam } = createWorld();
  const raised = await setTo(sam, 5);
  assert.equal(
    wordsOn(raised),
    "**The daily limit in this server is now 5.** It was 3. That's how many practice questions each person can answer in a day, from their next click. Questions a host posts don't count.",
  );
  assert.equal(raised.onlyFor, sam.id);
  assert.match(wordsOn(await setTo(sam, 2)), /is now 2\.\*\* It was 5\./);
  assert.equal(service.calls.length, 2);
});

test("setting the same number again doesn't claim it was different", async () => {
  const { sam } = createWorld();
  assert.match(wordsOn(await setTo(sam, 3)), /is now 3\.\*\* That's how many/);
});

test("the request has the agreed shape", async () => {
  const { service, sam } = createWorld();
  await setTo(sam, 5);
  const [call] = service.calls;
  const { path, body } = limitChange.raiseTheLimit;
  assert.equal(`/api/discord/v1${call!.path}`, path);
  assert.deepEqual(call!.body, { ...body, interactionId: call!.body.interactionId });
});

test("the command takes 1 to 50, and Discord hides it from everyone else", () => {
  const command = commandDefinitions().find(({ name }) => name === "daily-limit")!;
  assert.equal(command.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
  assert.ok("options" in command);
  const [option, ...others] = command.options!;
  assert.equal(others.length, 0);
  assert.ok(option?.type === ApplicationCommandOptionType.Integer);
  assert.deepEqual(
    [option.name, option.required, "min_value" in option && option.min_value],
    ["questions", true, 1],
  );
  assert.equal("max_value" in option && option.max_value, 50);
});

test("a number the service won't take changes nothing", async () => {
  // Discord stops these first. An old copy of the command might not.
  const { service, sam } = createWorld();
  for (const questions of [0, -1, 51]) {
    assert.equal(
      wordsOn(await setTo(sam, questions)),
      "**The daily limit can't be changed right now.** Nothing was changed.",
    );
  }
  assert.equal(service.limits.size, 0);
});

test("someone without Manage Server is refused, even a host", async () => {
  const { discord, service, maya, totals } = createWorld();
  const host = discord.person("100000000000000009", { roles: [HOST_ROLE] });
  for (const person of [maya, host]) {
    const reply = await setTo(person, 50);
    assert.equal(wordsOn(reply), "**Only someone with Manage Server can do this.**");
    assert.equal(reply.onlyFor, person.id);
  }
  assert.equal(service.limits.size, 0);
  assert.equal((await totals()).host_only, 2);
});

test("two servers keep their own limits", async () => {
  const { service, sam, tally } = createWorld();
  const elsewhere = new FakeDiscord({
    guild: "200000000000000002",
    channel: "300000000000000002",
    firstId: 5_000_000,
  });
  const quiet = { info: () => {}, warn: () => {}, error: () => {} };
  const api = createPracticeApi({
    apiUrl: "https://service.test",
    serviceKey: "synthetic-service-key",
    log: quiet,
    fetch: (url, init) => elsewhere.track(service.fetch(url, init)),
  });
  const config = { messageFormat: "layout", privateResult: "replace" } as const;
  elsewhere.connect(
    createBot(
      { api, config, log: quiet, tally },
      { rest: { makeRequest: elsewhere.makeRequest, retries: 0 } },
    ),
  );
  const other = elsewhere.person("100000000000000004", {
    permissions: PermissionFlagsBits.ManageGuild,
  });

  assert.match(wordsOn(await setTo(sam, 10)), /is now 10\.\*\* It was 3\./);
  // Never set there, so it still had the usual 3.
  assert.match(wordsOn(await setTo(other, 1)), /is now 1\.\*\* It was 3\./);
  assert.match(wordsOn(await setTo(sam, 12)), /It was 10\./);
  assert.deepEqual(
    [...service.limits],
    [
      ["200000000000000001", 12],
      ["200000000000000002", 1],
    ],
  );
});

test("a service without this setting is named, and nothing else is claimed", async () => {
  const service = new FakeService();
  const page = createPracticeApi({
    apiUrl: "https://service.test",
    serviceKey: "synthetic-service-key",
    log: { info: () => {}, warn: () => {}, error: () => {} },
    fetch: () => Promise.resolve(NO_SUCH_PAGE()),
    sleep: service.sleep,
  });
  const { interactionId, actor, scope } = limitChange.raiseTheLimit.body;
  assert.deepEqual(await page.setDailyLimit({ interactionId, actor, scope }, 5), {
    ok: false,
    problem: { reason: "FAILED", missing: true },
  });

  const world = createWorld();
  world.service.outage = { status: 404, body: "not the agreed shape" };
  assert.equal(
    wordsOn(await setTo(world.sam, 5)),
    "**The daily limit can't be changed from Discord yet.** The BrillPrep website may need its update first. Nothing was changed.",
  );
  // The rest of the bot carries on as it did.
  world.service.outage = null;
  assert.match(wordsOn(await world.maya.command("physics")), /Working|A velocity|van/);
});

test("a change that can't be confirmed says so, and is safe to repeat", async () => {
  const { service, sam } = createWorld();
  service.outage = "timeout";
  assert.match(wordsOn(await setTo(sam, 5)), /^\*\*Couldn't confirm that just now\.\*\*/);
  assert.equal(service.calls.length, 3);
  assert.equal(new Set(service.calls.map(({ body }) => body.interactionId)).size, 1);
  service.outage = null;
  assert.match(wordsOn(await setTo(sam, 5)), /is now 5\./);
});

test("the other refusals speak to an admin, not a student", async () => {
  const { service, sam } = createWorld();
  for (const [fault, words] of [
    ["paused", /switched off everywhere/],
    ["guildNotAllowed", /isn't set up in this server/],
    ["unauthorized", /can't be changed right now/],
  ] as const) {
    service.faults.push(fault);
    assert.match(wordsOn(await setTo(sam, 5)), words);
  }
});
