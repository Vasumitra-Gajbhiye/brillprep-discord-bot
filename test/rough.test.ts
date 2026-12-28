/** A busy channel, a slow or strict Discord, and restarts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { giveUpPosting } from "../src/bot";
import { buttonsOn, wordsOn, type Person } from "./support/fake-discord";
import { createWorld } from "./support/world";

const LETTERS = ["A", "B", "C", "D"];
const privateTo = (person: Person) => person.sees().filter(({ onlyFor }) => onlyFor === person.id);

test("100 students answer one card at once, and each gets only their own result", async () => {
  const { discord, service, post, totals } = createWorld();
  const card = await post();
  const before = structuredClone(card);
  const { replies } = await totals();
  discord.delay = () => 100 + Math.random() * 100;

  const students = Array.from({ length: 100 }, (_, i) =>
    discord.person(`1000000000000001${String(i).padStart(2, "0")}`),
  );
  const started = Date.now();
  const took: number[] = [];
  students.forEach((student, i) => student.tap(card, LETTERS[i % 4]!));
  const watch = setInterval(() => {
    const done = students.filter((student) =>
      privateTo(student).some((message) => /Working/.test(wordsOn(message))),
    ).length;
    while (took.length < done) took.push(Date.now() - started);
  }, 10);
  await discord.until(() => took.length === 100);
  clearInterval(watch);

  students.forEach((student, i) => {
    const mine = privateTo(student);
    assert.equal(mine.length, 1);
    const letter = LETTERS[i % 4]!;
    const verdict = letter === "C" ? /^```diff\n\+ ✅ Correct/ : /Not quite/;
    assert.match(wordsOn(mine[0]!), verdict);
  });
  assert.deepEqual(card, before, "nobody's tap changed the shared card");
  assert.equal(discord.messages.filter(({ onlyFor }) => onlyFor === null).length, 1);
  assert.equal(service.callsTo("/answers").length, 100);
  assert.deepEqual(await totals(), { replies: replies! + 100 });
  // Discord takes 100 to 200 ms for each of a reply's two requests here.
  assert.ok(took[99]! < 1_000, `the last answer took ${took[99]} ms`);
});

test("a click Discord has given up on isn't graded, and the next one works", async () => {
  const { discord, service, maya, post, totals } = createWorld();
  const card = await post();
  discord.patience = 20;
  discord.delay = ({ path }) => (path.endsWith("/callback") ? 60 : 0);
  await maya.press(card, "B");
  assert.equal(service.callsTo("/answers").length, 0);
  assert.equal(privateTo(maya).length, 0);
  assert.equal((await totals()).failed_replies, 1);

  discord.delay = () => 0;
  assert.match(wordsOn(await maya.press(card, "C")), /Correct/);
});

test("when Discord says to slow down, the reply waits and still arrives", async () => {
  const { discord, service, maya, post, totals } = createWorld();
  const card = await post();
  let refusals = 0;
  discord.fail = ({ path }) =>
    path.startsWith("/webhooks/") && (refusals += 1) <= 2 ? 429 : undefined;
  maya.tap(card, "B");
  await discord.until(() => /Why not B/.test(wordsOn(maya.latest())));
  assert.equal(service.callsTo("/answers").length, 1);
  const { discord_waits, failed_replies } = await totals();
  assert.deepEqual([discord_waits, failed_replies], [2, undefined]);
});

test("a question never turns up long after the host pressed Post", async () => {
  const { discord, service, sam, totals } = createWorld();
  const preview = await sam.command("challenge");
  discord.retryAfter = 600;
  discord.fail = ({ path }) => (path.startsWith("/channels/") ? 429 : undefined);
  await sam.press(preview, "Post to #physics-p1");
  assert.match(wordsOn(preview), /Couldn't post to #physics-p1/);
  assert.deepEqual(
    service.callsTo("/cards/state").map(({ action }) => action),
    ["open", "close"],
  );
  assert.equal(discord.messages.filter(({ onlyFor }) => onlyFor === null).length, 0);
  const { post_failed, discord_waits } = await totals();
  assert.deepEqual([post_failed, discord_waits], [1, 1]);
});

test("only a post gives up on a long wait, and never a student's reply", () => {
  const gives = (route: string, retryAfter: number) =>
    giveUpPosting({ route, retryAfter } as Parameters<typeof giveUpPosting>[0]);
  assert.equal(gives("/channels/:id/messages", 10_001), true);
  assert.equal(gives("/channels/:id/messages", 10_000), false);
  assert.equal(gives("/webhooks/:id/:token", 600_000), false);
});

test("a short wait only delays the post", async () => {
  const { discord, sam } = createWorld();
  const preview = await sam.command("challenge");
  let refused = false;
  discord.fail = ({ path }) => {
    if (refused || !path.startsWith("/channels/")) return undefined;
    refused = true;
    return 429;
  };
  sam.tap(preview, "Post to #physics-p1");
  await discord.until(() => /Posted to #physics-p1/.test(wordsOn(preview)));
  assert.equal(discord.messages.filter(({ onlyFor }) => onlyFor === null).length, 1);
});

test("stopping the bot lets a reply under way finish, and old buttons still work", async () => {
  const { discord, service, client, start, maya, leo, post } = createWorld();
  const card = await post();
  const mine = await maya.command("physics");
  service.hold();
  leo.tap(card, "B");
  await new Promise((resolve) => setTimeout(resolve, 20));
  await client.destroy();
  service.release();
  await discord.idle();
  assert.match(wordsOn(privateTo(leo)[0]!), /Why not B/);

  start();
  await maya.press(mine, "C");
  assert.match(wordsOn(mine), /your answer/);
  const again = await leo.press(card, "D");
  assert.match(wordsOn(again), /Why not B/, "the first answer still counts");
  assert.deepEqual(buttonsOn(card), LETTERS);
});

test("two copies of the bot give one reply and one grade between them", async () => {
  const { service, start, maya, logs, totals, post } = createWorld();
  const card = await post();
  start({ alongside: true });
  await maya.press(card, "B");
  assert.equal(privateTo(maya).length, 1);
  assert.match(wordsOn(privateTo(maya)[0]!), /Why not B/);
  assert.equal(service.callsTo("/answers").length, 1);
  assert.equal((await totals()).failed_replies, undefined);
  assert.deepEqual(
    logs.map(({ event }) => event),
    ["another_copy_answered"],
  );
});
