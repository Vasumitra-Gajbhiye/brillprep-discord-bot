import assert from "node:assert/strict";
import { test } from "node:test";
import { PermissionFlagsBits } from "discord.js";
import { createTally, sendEveryMinute, type DayTotals } from "../src/totals";
import { buttonsOn, CHANNEL, GUILD, linksOn, wordsOn } from "./support/fake-discord";
import { errors, lesson, LEAD, RETRY, type Fault } from "./support/fake-service";
import { createWorld } from "./support/world";

const LINK = { label: "Try a graph", url: "https://example.test/sample/graph" };
const DAY = 24 * 60 * 60 * 1000;

test("an ordinary answer counts as one reply, and says nothing about who", async () => {
  const { service, maya, post, totals } = createWorld();
  const card = await post();
  const { replies } = await totals();
  await maya.press(card, "B");
  assert.deepEqual(await totals(), { replies: replies! + 1 });

  const sent = service.calls.filter(({ path }) => path === "/totals").at(-1)!.body;
  assert.deepEqual(Object.keys(sent), ["run", "days"]);
  assert.deepEqual((sent as unknown as { days: object[] }).days, [
    { date: "2030-01-07", counts: { replies: replies! + 1 } },
  ]);
  for (const id of [maya.id, GUILD, CHANNEL, LEAD.ref]) {
    assert.ok(!JSON.stringify(sent).includes(id));
  }
});

const refusals: [keyof typeof errors, string][] = [
  ["paused", "paused"],
  ["guildNotAllowed", "not_set_up"],
  ["hostOnly", "host_only"],
  ["notYourCard", "expired_card"],
  ["cardNotFound", "expired_card"],
  ["cardClosed", "expired_card"],
  ["itemWithdrawn", "withdrawn"],
  ["dailyLimit", "daily_limit"],
  ["unauthorized", "failed_replies"],
];
for (const [fault, total] of refusals) {
  test(`${fault} is counted as ${total}`, async () => {
    const { service, maya, totals } = createWorld();
    const card = await maya.command("physics");
    const before = await totals();
    service.faults.push(fault);
    await maya.press(card, "B");
    assert.deepEqual(await totals(), { ...before, replies: before.replies! + 1, [total]: 1 });
  });
}

test("a reply that fails after every try counts once", async () => {
  const { service, maya, totals } = createWorld();
  const card = await maya.command("physics");
  service.faults.push("timeout", "html", "serverError");
  await maya.press(card, "B");
  assert.deepEqual(await totals(), { replies: 2, failed_replies: 1 });
});

test("a retry that works, and a glance that doesn't, aren't failures", async () => {
  const { service, maya, totals } = createWorld();
  service.faults.push("timeout");
  const card = await maya.command("physics");
  service.faults.push("timeout");
  await maya.press(card, "B");
  assert.deepEqual(await totals(), { replies: 2 });
});

test("no stock, no match and each place the website link shows are told apart", async () => {
  const { discord, service, maya, post, totals } = createWorld();
  service.privateStock = [null];
  await maya.command("physics");
  assert.deepEqual(await totals(), { replies: 1, no_stock: 1 });

  const reply = (body: object): Fault => ({ status: 200, body });
  service.faults.push(
    reply({ data: service.me }),
    reply({ data: { card: null, stock: "empty", continuation: LINK } }),
  );
  await maya.command("physics");
  assert.deepEqual(await totals(), { replies: 2, no_stock: 2, link_no_stock: 1 });

  const { status, body } = errors.dailyLimit;
  const details = { ...body.error.details, continuation: LINK };
  service.faults.push(reply({ data: service.me }), {
    status,
    body: { error: { ...body.error, details } },
  });
  await maya.command("physics");
  const { daily_limit, link_at_limit } = await totals();
  assert.deepEqual([daily_limit, link_at_limit], [1, 1]);

  service.results.set(LEAD.ref, lesson.missedChallenge.data.result);
  service.results.set(RETRY.ref, {
    ...lesson.solvedRetry.data.result,
    actions: ["web", "finish"],
    continuation: LINK,
  });
  const result = await maya.press(await post(), "B");
  const retry = await maya.press(result, "Try another like this");
  await maya.press(retry, "D");
  const { link_after_retry, no_match } = await totals();
  assert.deepEqual([link_after_retry, no_match], [1, undefined]);

  service.matched.retry = { card: null, stock: "empty" };
  maya.tapId(result, `bp1:y:${LEAD.ref}`);
  await discord.idle();
  assert.equal((await totals()).no_match, 1);
});

test("a website link that isn't offered isn't counted as shown", async () => {
  const { service, maya, post, totals } = createWorld();
  const result = { ...lesson.solvedRetry.data.result, actions: ["finish"], continuation: LINK };
  const card = await post();
  service.faults.push({ status: 200, body: { data: { result } } });
  assert.deepEqual(linksOn(await maya.press(card, "B")), []);
  assert.equal((await totals()).link_after_retry, undefined);
});

test("an offered check is a reply, and a post that worked isn't a failure", async () => {
  const { discord, service, sam, maya, totals } = createWorld();
  const { dueCheck } = lesson.challengeOnceTheCheckIsDue.data.result;
  service.faults.push({ status: 200, body: { data: { ...service.me, dueCheck } } });
  assert.match(wordsOn(await maya.command("physics")), /check is ready/);
  assert.deepEqual(await totals(), { replies: 1 });

  const preview = await sam.command("challenge");
  service.faultFor = (_path, { action }) => (action === "attach" ? "serverError" : undefined);
  await sam.press(preview, "Post to #physics-p1");
  assert.ok(discord.messages.some(({ onlyFor }) => onlyFor === null));
  assert.deepEqual(await totals(), { replies: 3 });
});

test("a reply is slow when it takes more than two seconds", async () => {
  const { service, clock, maya, totals } = createWorld();
  const card = await maya.command("physics");
  const takes = (ms: number) => {
    service.faultFor = () => {
      clock.now += ms;
      return undefined;
    };
  };
  takes(2_000);
  await maya.press(card, "B");
  assert.equal((await totals()).slow_replies, undefined);
  takes(2_001);
  await maya.command("me");
  assert.equal((await totals()).slow_replies, 1);
});

test("missing permissions are counted, before and after Discord refuses", async () => {
  const { discord, sam, post, totals } = createWorld();
  const preview = await sam.command("challenge");
  discord.permissions = PermissionFlagsBits.ViewChannel;
  await sam.press(preview, "Post to #physics-p1");
  assert.equal((await totals()).missing_permission, 1);

  // The permission was there when the host pressed Post, then wasn't.
  discord.permissions |= PermissionFlagsBits.SendMessages;
  discord.fail = ({ path }) => (path.startsWith("/channels/") ? 403 : undefined);
  await sam.press(preview, "Post to #physics-p1");
  assert.equal((await totals()).missing_permission, 2);
  assert.equal((await totals()).post_failed, undefined);

  discord.fail = () => undefined;
  await post();
  discord.fail = ({ method, path }) =>
    method === "PATCH" && path.startsWith("/channels/") ? 403 : undefined;
  const panel = sam.sees().find((message) => buttonsOn(message).includes("Close card"))!;
  await sam.press(panel, "Close card");
  assert.equal((await totals()).missing_permission, 3);
});

test("a post Discord breaks on is counted apart from a permission", async () => {
  const { discord, sam, totals } = createWorld();
  const preview = await sam.command("challenge");
  discord.fail = ({ path }) => (path.startsWith("/channels/") ? 500 : undefined);
  await sam.press(preview, "Post to #physics-p1");
  const { post_failed, missing_permission } = await totals();
  assert.deepEqual([post_failed, missing_permission], [1, undefined]);
});

/* ----------------------------- keeping count ----------------------------- */

function sentTo() {
  const sent: DayTotals[][] = [];
  let up = true;
  const totals = (_run: string, days: DayTotals[]) => {
    sent.push(days);
    return Promise.resolve(
      up
        ? ({ ok: true, data: { received: true } } as const)
        : ({ ok: false, problem: { reason: "FAILED" } } as const),
    );
  };
  return { api: { totals }, sent, down: () => (up = false), back: () => (up = true) };
}

test("an outage loses nothing, and a finished day is sent until it arrives", async () => {
  let now = Date.parse("2030-01-07T23:59:00Z");
  const tally = createTally({ now: () => now });
  const { api, sent, down, back } = sentTo();
  await tally.send(api);
  assert.equal(sent.length, 0, "nothing to say yet");

  tally.add("replies");
  down();
  await tally.send(api);
  now += 2 * 60_000;
  await tally.send(api);
  tally.add("replies");
  back();
  await tally.send(api);
  const both = [
    { date: "2030-01-07", counts: { replies: 1 } },
    { date: "2030-01-08", counts: { replies: 1 } },
  ];
  assert.deepEqual(sent.at(-1), both);
  tally.add("replies");
  await tally.send(api);
  assert.deepEqual(sent.at(-1), [{ date: "2030-01-08", counts: { replies: 2 } }]);
});

test("something counted at midnight, while yesterday is being sent, isn't lost", async () => {
  let now = Date.parse("2030-01-07T23:59:59Z");
  const tally = createTally({ now: () => now });
  const { api, sent } = sentTo();
  tally.add("replies");
  await tally.send({
    totals: (run, days) => {
      tally.add("replies");
      now += 2_000;
      return api.totals(run, days);
    },
  });
  await tally.send(api);
  assert.deepEqual(sent.at(-1), [{ date: "2030-01-07", counts: { replies: 2 } }]);
});

test("a long outage keeps the last seven days", async () => {
  let now = Date.parse("2030-01-01T12:00:00Z");
  const tally = createTally({ now: () => now });
  for (let day = 0; day < 10; day += 1, now += DAY) tally.add("replies");
  const { api, sent } = sentTo();
  await tally.send(api);
  assert.deepEqual(
    sent[0]!.map(({ date }) => date),
    ["04", "05", "06", "07", "08", "09", "10"].map((day) => `2030-01-${day}`),
  );
});

test("each minute online is counted and sent, and stopping sends the rest", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const tally = createTally({ now: () => Date.parse("2030-01-07T15:00:00Z") });
  const { api, sent } = sentTo();
  let online = true;
  const { stop } = sendEveryMinute(tally, { api, isOnline: () => online });
  t.mock.timers.tick(60_000);
  t.mock.timers.tick(60_000);
  online = false;
  t.mock.timers.tick(60_000);
  tally.add("replies");
  await stop();
  assert.deepEqual(sent.at(-1), [
    { date: "2030-01-07", counts: { online_minutes: 2, replies: 1 } },
  ]);
  const before = sent.length;
  t.mock.timers.tick(180_000);
  await Promise.resolve();
  assert.equal(sent.length, before);
});
