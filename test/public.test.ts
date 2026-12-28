/** `/physics` in front of the whole channel: everyone reads it, one person uses it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MessageFlags } from "discord.js";
import { commandDefinitions } from "../src/commands";
import {
  buttonsOn,
  linksOn,
  optionsOn,
  pressableOn,
  wordsOn,
  type Message,
} from "./support/fake-discord";
import { GRAPH, GRAPH_RESULT, lesson, progress, type Fault } from "./support/fake-service";
import { createWorld, type World } from "./support/world";

const LETTERS = ["A", "B", "C", "D"];
const NOTE =
  "**This is someone else's question.** Want one of your own? Run /physics to get started.";
const PRIVATE_WORDS = /only you|private/i;

const wait = () => new Promise((resolve) => setTimeout(resolve, 20));
const publicOnes = ({ discord }: World) =>
  discord.messages.filter(({ onlyFor }) => onlyFor === null);
/** Every result of the graph card offers these. */
const offering = (world: World, ...actions: string[]) =>
  world.service.results.set(GRAPH.ref, { ...GRAPH_RESULT, correct: false, actions });

/** Leo tries every button and menu on Maya's message. Nothing happens but a note to Leo. */
async function leoCannotUse(world: World, message: Message): Promise<void> {
  const { leo, maya, service, discord } = world;
  const before = structuredClone(message);
  const calls = service.calls.length;
  const mayaSaw = maya.sees().length;
  const tries = pressableOn(message).map((label) => () => leo.press(message, label));
  if (optionsOn(message).length) tries.push(() => leo.choose(message, "OTHER"));
  assert.ok(tries.length, "there is something to press");
  for (const attempt of tries) {
    const count = discord.messages.length;
    const note = await attempt();
    assert.equal(wordsOn(note), NOTE);
    assert.equal(note.onlyFor, leo.id);
    assert.deepEqual(buttonsOn(note), []);
    assert.equal(discord.messages.length, count + 1);
  }
  assert.deepEqual(message, before, "the public message didn't change");
  assert.equal(service.calls.length, calls, "the service heard nothing");
  assert.equal(maya.sees().length, mayaSaw, "Maya saw nothing");
}

for (const messageFormat of ["layout", "embed"] as const) {
  const newWorld = (config = {}) => createWorld({ messageFormat, ...config });

  test(`the whole flow is public, and only its owner can use it (${messageFormat})`, async () => {
    const world = newWorld();
    const { service, maya, leo } = world;
    offering(world, "practice", "report", "finish");

    const card = await maya.command("physics");
    assert.match(wordsOn(card), /Run \/physics for your own question$/);
    await leoCannotUse(world, card);

    await maya.press(card, "Report");
    assert.deepEqual(buttonsOn(card), [...LETTERS, "Cancel"]);
    await leoCannotUse(world, card);
    await maya.choose(card, "OTHER");
    assert.match(wordsOn(card), /Reported\./);

    service.faults.push("timeout", "timeout", "timeout");
    await maya.press(card, "C");
    assert.deepEqual(buttonsOn(card).at(-1), "Try again");
    await leoCannotUse(world, card);

    await maya.press(card, "Try again");
    assert.match(wordsOn(card), /Not quite[\s\S]*Working/);
    assert.deepEqual(buttonsOn(card), ["Next question", "Report", "Finish"]);
    await leoCannotUse(world, card);

    const next = await maya.press(card, "Next question");
    assert.notEqual(next.id, card.id);
    assert.deepEqual(buttonsOn(next), [...LETTERS, "Report"]);
    await leoCannotUse(world, next);

    await maya.press(card, "Report");
    await leoCannotUse(world, card);
    await maya.press(card, "Cancel");
    await maya.press(card, "Finish");
    assert.match(wordsOn(card), /-# Done for now\./);
    assert.deepEqual(buttonsOn(card), []);

    // Leo has read all of it, and it never claimed otherwise.
    assert.deepEqual(publicOnes(world), [card, next]);
    for (const message of [card, next]) {
      assert.ok(leo.sees().includes(message));
      assert.doesNotMatch(wordsOn(message), PRIVATE_WORDS);
    }
    const used = service.callsTo("/answers").map(({ actor }) => actor.discordUserId);
    assert.ok(used.length && used.every((id) => id === maya.id));
  });

  test(`a retry, a guess and a check stay public and stay theirs (${messageFormat})`, async () => {
    for (const [action, label] of [
      ["retry", "Try another like this"],
      ["guessed", "I guessed"],
      ["check", "Try the motion check"],
    ] as const) {
      const world = newWorld();
      const { service, maya } = world;
      service.matched.check = lesson.retryCard.data;
      const { dueCheck } = lesson.challengeOnceTheCheckIsDue.data.result;
      const actions = [action, "report", "finish"];
      service.results.set(GRAPH.ref, { ...GRAPH_RESULT, actions, dueCheck });
      const card = await maya.command("physics");
      await maya.press(card, "C");
      assert.deepEqual(buttonsOn(card), [label, "Report", "Finish"]);
      await leoCannotUse(world, card);
      const next = await maya.press(card, label);
      assert.equal(next.onlyFor, null);
      await leoCannotUse(world, next);
      if (action === "guessed") {
        assert.match(wordsOn(card), /Marked as a guess\./);
        assert.match(wordsOn(next), /^-# Thanks for saying/);
      }
      for (const message of publicOnes(world)) {
        assert.doesNotMatch(wordsOn(message), PRIVATE_WORDS);
      }
    }
  });

  test(`a check offer and the notices in the flow are public and theirs (${messageFormat})`, async () => {
    const world = newWorld();
    const { service, maya } = world;
    service.me = lesson.meWithDueCheck.data;
    const offer = await maya.command("physics");
    assert.deepEqual(buttonsOn(offer), ["Try the motion check", "Something new"]);
    await leoCannotUse(world, offer);
    await maya.press(offer, "Something new");
    assert.deepEqual(buttonsOn(offer), [...LETTERS, "Report"]);
    assert.equal(offer.onlyFor, null);
    service.me = progress.meNewStudent.data;

    service.faults.push("cardClosed");
    await maya.press(offer, "A");
    assert.deepEqual(buttonsOn(offer), ["Start a fresh question"]);
    await leoCannotUse(world, offer);
    await maya.press(offer, "Start a fresh question");
    assert.deepEqual(buttonsOn(offer), [...LETTERS, "Report"]);

    service.faults.push("dailyLimit");
    const limit = await maya.press(offer, "A");
    assert.equal(limit.onlyFor, null);
    assert.deepEqual(buttonsOn(limit), ["Practise on BrillPrep", "Done"]);
    await leoCannotUse(world, limit);

    service.privateStock = [null];
    const empty = await maya.command("physics");
    assert.equal(empty.onlyFor, null);
    await leoCannotUse(world, empty);
    for (const message of publicOnes(world)) {
      assert.doesNotMatch(wordsOn(message), PRIVATE_WORDS);
    }
  });

  test(`everyone sees the verdict and that today's questions are done (${messageFormat})`, async () => {
    const world = newWorld();
    const { service, maya, leo } = world;
    const allowance = { limit: 3, used: 3, remaining: 0, resetsAt: "2030-01-08T00:00:00.000Z" };
    service.results.set(GRAPH.ref, {
      ...GRAPH_RESULT,
      actions: ["report", "finish"],
      allowance: { ...allowance, counted: true },
    });
    const card = await maya.command("physics");
    await maya.press(card, "C");
    assert.deepEqual(leo.sees(), [card]);
    const words = wordsOn(leo.latest());
    assert.match(words, /```diff\n- ❌ Not quite\n```[\s\S]*Working/);
    assert.match(words, /That was today's last question[\s\S]*brillprep\.com/);
    assert.deepEqual(linksOn(card), ["https://brillprep.com"]);
    await leoCannotUse(world, card);
  });

  test(`a press by someone else never holds up the owner's (${messageFormat})`, async () => {
    const { discord, service, maya, leo } = newWorld();
    const card = await maya.command("physics");
    leo.tap(card, "D");
    maya.tap(card, "C");
    leo.tap(card, "Report");
    await discord.idle();
    assert.match(wordsOn(card), /Why not C/);
    const answers = service.callsTo("/answers");
    assert.deepEqual(
      answers.map(({ actor, selected }) => [actor.discordUserId, selected]),
      [[maya.id, "C"]],
    );
    assert.deepEqual(
      leo
        .sees()
        .filter(({ onlyFor }) => onlyFor)
        .map(wordsOn),
      [NOTE, NOTE],
    );

    // Leo's screen can still show the old buttons while Maya's answer is checked.
    const next = await maya.command("physics");
    const stale = structuredClone(next);
    service.hold();
    maya.tap(next, "C");
    await wait();
    const locked = structuredClone(next);
    leo.tap(stale, "A");
    await wait();
    assert.equal(wordsOn(leo.latest()), NOTE);
    assert.deepEqual(next, locked);
    service.release();
    await discord.idle();
    assert.match(wordsOn(next), /Why not C/);
  });

  test(`a posted card's results and /me stay private (${messageFormat})`, async () => {
    const world = newWorld();
    const { service, maya, leo, post } = world;
    offering(world, "practice", "report", "finish");
    const shared = await post();
    const before = structuredClone(shared);
    const mine = await maya.press(shared, "B");
    const theirs = await leo.press(shared, "C");
    assert.equal(mine.onlyFor, maya.id);
    assert.equal(theirs.onlyFor, leo.id);
    const again = await maya.press(mine, "Report").then(() => maya.press(mine, "Cancel"));
    assert.equal(again.id, mine.id);

    service.me = progress.meWithHistory.data;
    const me = await maya.command("me");
    const saved = { ...GRAPH_RESULT, actions: ["practice", "report", "finish"] };
    service.faults.push({ status: 200, body: { data: { result: saved } } });
    const opened = await maya.choose(me, GRAPH.ref);
    assert.notEqual(opened.id, me.id);
    // Practice that starts from a private message stays there.
    const next = await maya.press(opened, "Next question");
    assert.match(wordsOn(next), /Only you can see this card$/);
    await maya.press(next, "C");
    const forget = await maya.command("forget");
    for (const message of [me, opened, next, forget]) assert.equal(message.onlyFor, maya.id);

    assert.deepEqual(shared, before);
    assert.deepEqual(publicOnes(world), [shared]);
  });

  test(`private messages from before the update still work in place (${messageFormat})`, async () => {
    const world = newWorld();
    const { discord, maya } = world;
    offering(world, "practice", "report", "finish");
    const card = await maya.command("physics");
    // As the last version sent it. Nothing here says who it belongs to.
    Object.assign(card, {
      onlyFor: maya.id,
      flags: card.flags | MessageFlags.Ephemeral,
      startedBy: null,
    });
    const words = JSON.stringify([card.components, card.embeds]);
    const old = words.replace(/Run \/physics for your own question/, "Only you can see this card");
    [card.components, card.embeds] = JSON.parse(old) as [never, never];

    await maya.press(card, "Report");
    await maya.press(card, "Cancel");
    assert.match(wordsOn(card), /Only you can see this card$/);
    await maya.press(card, "C");
    assert.match(wordsOn(card), /Why not C/);
    const next = await maya.press(card, "Next question");
    assert.equal(next.onlyFor, maya.id);
    assert.match(wordsOn(next), /Only you can see this card$/);
    await maya.press(card, "Finish");
    assert.match(wordsOn(card), /Done for now/);
    assert.deepEqual(discord.messages, [card, next]);
  });

  test(`results sent underneath are public too, however many (${messageFormat})`, async () => {
    const world = newWorld({ privateResult: "below" });
    const { service, maya } = world;
    const long = (words: string, times: number) =>
      Array.from({ length: times }, (_, i) => ({ type: "text", text: `${i} ${words.repeat(20)}` }));
    const result = { ...GRAPH_RESULT, note: long("note ", 22), summary: long("step_", 32) };
    service.results.set(GRAPH.ref, { ...result, actions: ["report", "finish"] });
    const card = await maya.command("physics");
    await maya.press(card, "C");
    const [first, verdict, working] = publicOnes(world);
    assert.equal(first, card);
    assert.match(wordsOn(verdict!), /Not quite/);
    assert.match(wordsOn(working!), /31 step/);
    await leoCannotUse(world, verdict!);
    await maya.press(verdict!, "Finish");
    assert.match(wordsOn(verdict!), /Done for now/);
  });
}

test("who a question belongs to survives a restart and a server that isn't cached", async () => {
  const world = createWorld({}, { cached: false });
  const { client, start, maya } = world;
  offering(world, "practice", "report", "finish");
  const card = await maya.command("physics");
  await maya.press(card, "C");
  const next = await maya.press(card, "Next question");
  await client.destroy();
  start();
  await leoCannotUse(world, card);
  await leoCannotUse(world, next);
  await maya.press(next, "C");
  assert.match(wordsOn(next), /Why not C/);
});

for (const fault of ["guildNotAllowed", "unauthorized"] satisfies Fault[]) {
  test(`a setup problem is told to one person, and the channel stays clean (${fault})`, async () => {
    const world = createWorld();
    const { discord, service, maya, leo } = world;
    service.outage = fault;
    const notice = await maya.command("physics");
    assert.equal(notice.onlyFor, maya.id);
    assert.equal(notice.thinking, false);
    assert.equal(leo.sees().length, 0);
    assert.equal(discord.messages.length, 1);

    // On a message they already have, that message comes back as it was.
    service.outage = null;
    service.me = lesson.meWithDueCheck.data;
    const offer = await maya.command("physics");
    const words = wordsOn(offer);
    service.outage = fault;
    const why = await maya.press(offer, "Something new");
    assert.equal(why.onlyFor, maya.id);
    assert.equal(wordsOn(offer), words);
    assert.deepEqual(buttonsOn(offer), ["Try the motion check", "Something new"]);
  });
}

test("an unexpected error is told to one person, not left thinking in the channel", async () => {
  const { discord, maya, leo } = createWorld();
  discord.fail = ({ method }) => (method === "PATCH" ? 500 : undefined);
  const notice = await maya.command("physics");
  assert.match(wordsOn(notice), /unavailable right now/);
  assert.equal(notice.onlyFor, maya.id);
  assert.equal(leo.sees().length, 0);
});

test("a host can't close a student's question from the message menu", async () => {
  const { service, maya, sam } = createWorld();
  const card = await maya.command("physics");
  const calls = service.calls.length;
  const reply = await sam.messageCommand("Close card", card);
  assert.match(wordsOn(reply), /isn't a BrillPrep question you can close/);
  assert.equal(reply.onlyFor, sam.id);
  assert.equal(service.calls.length, calls);
  assert.deepEqual(buttonsOn(card), [...LETTERS, "Report"]);
});

test("a public message from the old bot isn't changed, and belongs to nobody", async () => {
  const { discord, maya, leo } = createWorld();
  const card = await maya.command("physics");
  const before = structuredClone(card);
  for (const person of [maya, leo]) {
    person.tapId(card, "question_1_A");
    await discord.idle();
    assert.match(wordsOn(person.latest()), /This card has expired/);
    assert.equal(person.latest().onlyFor, person.id);
  }
  assert.deepEqual(card, before);
});

test("/physics says before anyone uses it that the channel will see it", () => {
  const physics = commandDefinitions().find(({ name }) => name === "physics");
  assert.ok(physics && "description" in physics);
  assert.equal(physics.description, "One practice question. Everyone in the channel can see it");
});
