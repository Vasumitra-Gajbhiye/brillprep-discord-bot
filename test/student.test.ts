import assert from "node:assert/strict";
import { test } from "node:test";
import { ComponentType, MessageFlags } from "discord.js";
import { buttonsOn, flatten, wordsOn } from "./support/fake-discord";
import { CABLE_CAR, GRAPH, responses, type Fault } from "./support/fake-service";
import { createWorld } from "./support/world";

const spaces = (text: string) => text.replaceAll("\u00a0", " ").replaceAll("\u2003", " ");
const LETTERS = ["A", "B", "C", "D"];

test("two students get their own results and the shared card never changes", async () => {
  const { discord, maya, leo, post } = createWorld();
  const card = await post();
  const before = structuredClone(card);

  const wrong = await maya.press(card, "B");
  assert.equal(
    spaces(wordsOn(wrong)),
    [
      "```diff\n- ❌ Not quite\n```\n**It's C, 50 m.**",
      "**Why not B**",
      "35 m is ½ × 14 × 5.0. That works when the tram stops completely, but here it is still moving at 6 m s⁻¹.",
      "**Working**",
      "Average speed = (14 + 6) ÷ 2 = 10 m s⁻¹.",
      "Distance = 10 × 5.0 = 50 m.",
    ].join("\n"),
  );
  assert.deepEqual(buttonsOn(wrong), ["Report", "Finish"]);

  const right = await leo.press(card, "C");
  assert.match(spaces(wordsOn(right)), /^```diff\n\+ ✅ Correct\n```\n\*\*C, 50 m\.\*\*\n\*\*Working\*\*/);

  assert.deepEqual(card, before);
  assert.deepEqual(buttonsOn(card), LETTERS);
  assert.ok(!leo.sees().includes(wrong) && !maya.sees().includes(right));
  assert.equal(discord.messages.filter(({ onlyFor }) => onlyFor === null).length, 1);
  assert.equal(wrong.replyTo, card.id);
});

test("nothing about the answer reaches Discord before a tap", async () => {
  const { discord, maya, post } = createWorld();
  await post();
  await maya.command("physics");
  // The host's own panel suggests a thread for the working. It holds none.
  const sent = JSON.stringify(discord.calls).replace("put the working in spoilers", "");
  assert.doesNotMatch(sent, /working|average|correct|exam tip|why not|misconception/i);
});

for (const messageFormat of ["layout", "embed"] as const) {
  test(`a value keeps its unit through posting, answering and redrawing (${messageFormat})`, async () => {
    const { discord, maya, post } = createWorld({ messageFormat });
    await maya.press(await post(), "B");
    await maya.press(await maya.command("physics"), "C");
    const shown = discord.messages.map(wordsOn).join("\n");
    assert.match(shown, /14\u00a0m\u00a0s⁻¹/);
    assert.match(shown, /42\u00a0m\u2003✅ correct answer/);
    assert.doesNotMatch(shown, /\d (?:m|s)(?![\p{L}])|m s⁻¹/u);
  });
}

test("a wrong answer with no note says only which letter they chose", async () => {
  const { maya, post } = createWorld();
  const words = wordsOn(await maya.press(await post(), "A"));
  assert.match(words, /You chose A\./);
  assert.doesNotMatch(words, /Why not/);
  assert.match(words, /\*\*Working\*\*/);
});

test("tapping again, even another letter, returns the first answer", async () => {
  const { maya, post } = createWorld();
  const card = await post();
  await maya.press(card, "B");
  const again = wordsOn(await maya.press(card, "C"));
  assert.match(
    again,
    /^-# You answered this <t:1894028531:R>\. Your first answer, B, is the one that counts\./,
  );
  assert.match(spaces(again), /Not quite\n```\n\*\*It's C, 50 m\./);
});

test("two quick taps on a shared card give two replies with the same answer", async () => {
  const { discord, service, maya, post } = createWorld();
  const card = await post();
  service.hold();
  maya.tap(card, "B");
  maya.tap(card, "C");
  await new Promise((resolve) => setTimeout(resolve, 20));
  // Both show Discord's own "thinking" and stay private while we wait.
  assert.deepEqual(
    maya
      .sees()
      .slice(-2)
      .map(({ thinking }) => thinking),
    [true, true],
  );
  service.release();
  await discord.idle();
  const [first, second] = maya.sees().slice(-2).map(wordsOn);
  assert.match(first!, /Why not B/);
  assert.match(second!, /Your first answer, B,.*[\s\S]*Why not B/);
});

test("/physics is private, keeps the graph in place and turns into its result", async () => {
  const { discord, maya, leo } = createWorld();
  const card = await maya.command("physics");
  assert.equal(card.onlyFor, maya.id);
  assert.equal(leo.sees().length, 0);
  assert.equal(
    spaces(wordsOn(card)),
    [
      "-# 9702 · Paper 1 practice · Motion",
      "The graph shows how the velocity of a van changes over 6.0 s.",
      "[picture: Velocity–time graph: a straight line from 4 m/s at 0 s to 10 m/s at 6.0 s.]",
      "How far does the van travel in the 6.0 s?",
      "**A** 18 m\n**B** 24 m\n**C** 30 m\n**D** 42 m",
      "-# BrillPrep Original · Only you can see this card",
    ].join("\n"),
  );
  assert.deepEqual(buttonsOn(card), [...LETTERS, "Report"]);

  const result = await maya.press(card, "C");
  assert.equal(result.id, card.id);
  assert.equal(discord.messages.length, 1);
  const words = spaces(wordsOn(result));
  assert.match(words, /\*\*C\*\* 30 m ❌ your answer\n\*\*D\*\* 42 m ✅ correct answer/);
  assert.match(
    words,
    /\[picture: Velocity.*\][\s\S]*Not quite\n```\n\*\*It's D, 42 m\.[\s\S]*Why not C[\s\S]*Working[\s\S]*Exam tip/,
  );
  assert.deepEqual(buttonsOn(result), ["Report", "Finish"]);
});

test("a right answer on a private card is marked once", async () => {
  const { maya } = createWorld();
  const result = await maya.press(await maya.command("physics"), "D");
  assert.match(spaces(wordsOn(result)), /\*\*D\*\* 42 m ✅ your answer, correct\n/);
  assert.doesNotMatch(wordsOn(result), /❌/);
});

test("a private card locks and says so while the answer is checked", async () => {
  const { discord, service, maya } = createWorld();
  const card = await maya.command("physics");
  service.hold();
  maya.tap(card, "C");
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(buttonsOn(card), ["(A)", "(B)", "(C)", "(D)"]);
  assert.match(wordsOn(card), /Checking your answer…/);
  service.release();
  await discord.idle();
  assert.match(wordsOn(card), /Not quite/);
});

test("a double tap on a private card is graded once", async () => {
  const { discord, service, maya } = createWorld();
  const card = await maya.command("physics");
  const id = (letter: string) => `bp1:a:${GRAPH.ref}:${letter}`;
  maya.tapId(card, id("C"));
  maya.tapId(card, id("D"));
  await discord.idle();
  assert.equal(service.callsTo("/answers").length, 1);
  assert.match(wordsOn(card), /Why not C/);
  assert.equal(discord.messages.length, 1);
});

test("the result can go under a private card instead", async () => {
  const { discord, maya } = createWorld({ privateResult: "below" });
  const card = await maya.command("physics");
  const result = await maya.press(card, "C");
  assert.notEqual(result.id, card.id);
  assert.equal(result.onlyFor, maya.id);
  assert.deepEqual(buttonsOn(card), ["(A)", "(B)", "(C)", "(D)"]);
  assert.doesNotMatch(wordsOn(card), /Checking/);
  assert.match(wordsOn(result), /^```diff\n- ❌ Not quite/);
  assert.equal(discord.messages.length, 2);
});

test("a timeout on a shared card can be retried with the same letter", async () => {
  const { service, maya, post } = createWorld();
  const card = await post();
  service.faults.push("timeout", "timeout", "timeout");
  const failed = await maya.press(card, "B");
  assert.match(
    wordsOn(failed),
    /Your answer, B, is safe to send again\. It won't be counted twice\./,
  );
  assert.deepEqual(buttonsOn(failed), ["Try again"]);
  const result = await maya.press(failed, "Try again");
  assert.equal(result.id, failed.id);
  assert.match(wordsOn(result), /Why not B/);
});

test("a timeout on a private card keeps the question and can be retried", async () => {
  const { discord, service, maya } = createWorld();
  const card = await maya.command("physics");
  service.faults.push("html", "html", "html");
  await maya.press(card, "C");
  assert.deepEqual(buttonsOn(card), ["(A)", "(B)", "(C)", "(D)", "Try again"]);
  assert.match(wordsOn(card), /The graph shows[\s\S]*Your answer, C, is safe to send again/);
  await maya.press(card, "Try again");
  assert.match(spaces(wordsOn(card)), /30 m ❌ your answer[\s\S]*Why not C/);
  assert.doesNotMatch(wordsOn(card), /safe to send again/);
  assert.equal(discord.messages.length, 1);
});

test("an answer saved before the reply was lost comes back as a first answer", async () => {
  const { service, maya, post } = createWorld();
  const card = await post();
  const result = responses.wrongWithNote.data;
  service.faults.push("timeout", { status: 200, body: { data: result } });
  const words = wordsOn(await maya.press(card, "B"));
  assert.doesNotMatch(words, /You answered this/);
  const [first, second] = service.callsTo("/answers");
  assert.equal(first!.interactionId, second!.interactionId);
});

const PROBLEMS: [Fault, RegExp, string[]][] = [
  ["unauthorized", /^\*\*Practice is unavailable right now\.\*\* Nothing you did was lost\.$/, []],
  ["guildNotAllowed", /^\*\*Practice isn't set up in this channel\.\*\*$/, []],
  [
    "paused",
    /^\*\*Practice is paused here for now\.\*\* Your past results are saved\.$/,
    [],
  ],
  ["cardNotOpen", /^\*\*This one isn't open yet\.\*\*$/, []],
  ["rateLimited", /^\*\*One moment\.\*\* Try that again in a few seconds\.$/, []],
  [
    "itemWithdrawn",
    /^\*\*We've withdrawn this question to check it\.\*\* Nothing is counted/,
    ["Start a fresh question"],
  ],
  [
    "cardClosed",
    /^\*\*This card has closed\.\*\* You can still practise/,
    ["Start a fresh question"],
  ],
  ["cardNotFound", /^\*\*This card has expired\.\*\*$/, ["Start a fresh question"]],
  ["notYourCard", /^\*\*This card belongs to someone else\.\*\*$/, ["Start a fresh question"]],
  [
    "dailyLimit",
    /^\*\*You've done today's 3\.\*\* Your worked answers are above\. More questions unlock at <t:1894060800:t>\.$/,
    ["Done"],
  ],
];

for (const [fault, words, buttons] of PROBLEMS) {
  test(`${JSON.stringify(fault)} is explained privately on both kinds of card`, async () => {
    const { service, maya, leo, post } = createWorld();
    const shared = await post();
    service.outage = fault;
    const notice = await maya.press(shared, "B");
    assert.match(wordsOn(notice), words);
    assert.deepEqual(buttonsOn(notice), buttons);
    assert.equal(notice.onlyFor, maya.id);
    assert.deepEqual(buttonsOn(shared), LETTERS);

    service.outage = null;
    const card = await leo.command("physics");
    const before = wordsOn(card);
    service.outage = fault;
    const answer = await leo.press(card, "C");
    assert.match(wordsOn(answer), words);
    if (buttons[0] === "Start a fresh question") {
      assert.equal(answer.id, card.id);
    } else {
      // Nothing is wrong with the card, so it comes back as it was.
      assert.notEqual(answer.id, card.id);
      assert.equal(wordsOn(card), before);
      assert.deepEqual(buttonsOn(card), [...LETTERS, "Report"]);
    }
  });
}

test("a dead card leads to a fresh one in the same message", async () => {
  const { service, maya, post } = createWorld();
  const shared = await post();
  service.faults.push("cardNotFound");
  const notice = await maya.press(shared, "B");
  const card = await maya.press(notice, "Start a fresh question");
  assert.equal(card.id, notice.id);
  assert.deepEqual(buttonsOn(card), [...LETTERS, "Report"]);
});

test("no stock and the daily limit never share words", async () => {
  const { service, maya } = createWorld();
  service.privateStock = [null];
  const empty = await maya.command("physics");
  assert.match(wordsOn(empty), /every question we have ready[\s\S]*This isn't a limit/);
  await maya.press(empty, "Done");
  assert.match(wordsOn(empty), /-# Done for now\./);
  assert.deepEqual(buttonsOn(empty), []);
});

test("/physics recovers when the service is down", async () => {
  const { service, maya } = createWorld();
  service.outage = "serverError";
  const failed = await maya.command("physics");
  service.outage = null;
  assert.match(wordsOn(failed), /Couldn't get a question just now\.\*\* Nothing was used up\./);
  const card = await maya.press(failed, "Try again");
  assert.deepEqual(buttonsOn(card), [...LETTERS, "Report"]);
});

test("a card they already had open says so, and an allowance shows when it was used", async () => {
  const { service, maya } = createWorld();
  service.privateStock = [{ ...GRAPH, resumed: true }];
  const card = await maya.command("physics");
  assert.match(wordsOn(card), /^-# You still have this one open\./);

  const { result } = responses.wrongWithEveryOptionalField.data;
  const reply = (remaining: number): Fault => ({
    status: 200,
    body: {
      data: { result: { ...result, allowance: { ...result.allowance, counted: true, remaining } } },
    },
  });
  service.faults.push(reply(2));
  await maya.press(card, "B");
  assert.match(wordsOn(card), /-# 2 of 3 left today · more at <t:1894060800:t>$/);

  const last = await maya.command("physics");
  service.faults.push(reply(0));
  await maya.press(last, "B");
  assert.match(wordsOn(last), /-# That was today's last one · more at <t:/);
});

test("actions this version doesn't know are left out", async () => {
  const { service, maya, post } = createWorld();
  const card = await post();
  const { result: sent } = responses.wrongWithNote.data;
  const actions = ["dance", ...sent.actions];
  service.faults.push({ status: 200, body: { data: { result: { ...sent, actions } } } });
  const result = await maya.press(card, "B");
  assert.deepEqual(buttonsOn(result), ["Report", "Finish"]);
});

test("finishing keeps the working and removes the buttons", async () => {
  const { discord, maya, post } = createWorld();
  const result = await maya.press(await post(), "B");
  await maya.press(result, "Finish");
  assert.match(wordsOn(result), /Working[\s\S]*-# Done for now\.$/);
  assert.deepEqual(buttonsOn(result), []);
  assert.equal(discord.messages.length, 3);
});

test("reporting after answering keeps the result", async () => {
  const { service, maya, post } = createWorld();
  const result = await maya.press(await post(), "B");
  await maya.press(result, "Report");
  assert.deepEqual(buttonsOn(result), ["Cancel", "Finish"]);
  await maya.press(result, "Cancel");
  assert.deepEqual(buttonsOn(result), ["Report", "Finish"]);
  await maya.press(result, "Report");
  await maya.choose(result, "TYPO_OR_FORMATTING");
  assert.match(
    wordsOn(result),
    /Working[\s\S]*Reported\. A reviewer will check it\. Your result stays/,
  );
  assert.deepEqual(buttonsOn(result), ["Finish"]);
  assert.equal(service.callsTo("/reports")[0]!.type, "TYPO_OR_FORMATTING");
});

test("reporting before answering gives nothing away and the card still works", async () => {
  const { maya } = createWorld();
  const card = await maya.command("physics");
  await maya.press(card, "Report");
  assert.deepEqual(buttonsOn(card), [...LETTERS, "Cancel"]);
  await maya.press(card, "Cancel");
  assert.deepEqual(buttonsOn(card), [...LETTERS, "Report"]);
  await maya.press(card, "Report");
  await maya.choose(card, "DIAGRAM_UNCLEAR_OR_MISSING");
  assert.match(wordsOn(card), /Reported\. A reviewer will check it\. You can still answer\./);
  assert.deepEqual(buttonsOn(card), LETTERS);
  await maya.press(card, "C");
  assert.match(wordsOn(card), /Not quite/);
});

test("a report that doesn't send says so and can be tried again", async () => {
  const { service, maya, post } = createWorld();
  const result = await maya.press(await post(), "B");
  await maya.press(result, "Report");
  service.faults.push("timeout", "timeout", "timeout");
  const notice = await maya.choose(result, "OTHER");
  assert.match(wordsOn(notice), /Couldn't send that just now\.\*\* Press Report to try again\./);
  assert.deepEqual(buttonsOn(result), ["Report", "Finish"]);
});

test("a result too long for one message sends the working straight after", async () => {
  const { service, maya, post } = createWorld();
  const card = await post();
  const long = (words: string, times: number) =>
    Array.from({ length: times }, (_, i) => ({ type: "text", text: `${i} ${words.repeat(20)}` }));
  const result = {
    ...responses.wrongWithNote.data.result,
    note: long("note ", 16),
    summary: long("step_", 22),
  };
  service.faults.push({ status: 200, body: { data: { result } } });
  await maya.press(card, "B");
  const [first, second] = maya.sees().slice(-2);
  assert.match(wordsOn(first!), /Why not B/);
  assert.doesNotMatch(wordsOn(first!), /Working/);
  assert.deepEqual(buttonsOn(first!), ["Report", "Finish"]);
  assert.match(wordsOn(second!), /^\*\*Working\*\*\n0 step/);
  assert.match(wordsOn(second!), /\n21 step/);
  assert.equal(second!.onlyFor, maya.id);
});

test("a private result too long for its card goes underneath it", async () => {
  const { service, maya } = createWorld();
  const stem = Array.from({ length: 6 }, () => ({ type: "text", text: "word ".repeat(80) }));
  service.privateStock = [{ ...GRAPH, stem }];
  const card = await maya.command("physics");
  const note = [{ type: "text", text: "note ".repeat(400) }];
  const { result } = responses.wrongWithNote.data;
  service.faults.push({ status: 200, body: { data: { result: { ...result, note } } } });
  await maya.press(card, "B");
  assert.match(wordsOn(card), /your answer/);
  assert.doesNotMatch(wordsOn(card), /Not quite/);
  assert.match(wordsOn(maya.latest()), /Not quite[\s\S]*Working/);
});

test("buttons from the old bot get a private notice", async () => {
  const { discord, service, maya, post } = createWorld();
  const card = await post();
  maya.tapId(card, "question_1_A");
  await discord.idle();
  assert.match(wordsOn(maya.latest()), /This card has expired/);
  assert.equal(maya.latest().onlyFor, maya.id);
  assert.equal(service.callsTo("/answers").length, 0);
});

test("outside a server there is no practice and no service call", async () => {
  const { service, maya } = createWorld();
  const reply = await maya.command("physics", { guild: false });
  assert.match(wordsOn(reply), /isn't set up in this channel/);
  assert.equal(service.calls.length, 0);
});

test("an interaction Discord has given up on is never graded", async () => {
  const { discord, service, logs, maya } = createWorld();
  maya.startCommand("physics", { expired: true });
  await discord.idle();
  assert.equal(service.calls.length, 0);
  assert.equal(logs.at(-1)!.event, "interaction_failed");
  assert.ok((await maya.command("physics")).components.length, "the bot still works");
});

test("an answer that can't be shown is replaced by a notice, not left thinking", async () => {
  const { service, maya, post } = createWorld();
  const card = await post();
  const { result } = responses.wrongWithNote.data;
  const summary = [{ type: "text", text: "_".repeat(3_000) }];
  const note = [{ type: "text", text: "_".repeat(3_000) }];
  service.faults.push({ status: 200, body: { data: { result: { ...result, note, summary } } } });
  const notice = await maya.press(card, "B");
  assert.equal(notice.thinking, false);
  assert.match(wordsOn(notice), /unavailable right now/);
});

test("dismissing a card while it's checked brings no notice, and the answer is kept", async () => {
  const { discord, service, maya, post } = createWorld();
  const card = await post();
  service.hold();
  maya.tap(card, "B");
  await new Promise((resolve) => setTimeout(resolve, 20));
  discord.messages.splice(discord.messages.indexOf(maya.latest()), 1);
  service.release();
  await discord.idle();
  assert.equal(maya.latest().id, card.id);
  assert.match(wordsOn(await maya.press(card, "C")), /Your first answer, B/);
});

test("if Discord refuses layout messages, the same words arrive as an embed", async () => {
  const { discord, logs, maya, post } = createWorld();
  const card = await post();
  discord.refuseLayout = true;
  const result = await maya.press(card, "B");
  assert.equal(result.flags & MessageFlags.IsComponentsV2, 0);
  assert.match(spaces(wordsOn(result)), /Not quite\n```\n\*\*It's C, 50 m[\s\S]*Why not B[\s\S]*Working/);
  assert.equal(logs.filter(({ event }) => event === "layout_rejected").length, 1);

  const start = await maya.command("physics");
  assert.equal(start.flags & MessageFlags.IsComponentsV2, 0);
});

test("a result still arrives when only the finished layout card is refused", async () => {
  const { discord, maya } = createWorld();
  const card = await maya.command("physics");
  // The locked card goes through. The edit that adds the result doesn't.
  discord.fail = ({ method, body }) => (method === "PATCH" && body.flags ? 400 : undefined);
  const result = await maya.press(card, "C");
  assert.notEqual(result.id, card.id);
  assert.equal(result.onlyFor, maya.id);
  assert.match(wordsOn(result), /Not quite[\s\S]*Working/);
});

test("the whole lesson works as embeds, with the picture described in words", async () => {
  const { service, maya, post } = createWorld({ messageFormat: "embed" });
  const shared = await post();
  const result = await maya.press(shared, "B");
  assert.match(wordsOn(result), /Why not B/);
  assert.deepEqual(buttonsOn(shared), LETTERS);

  const card = await maya.command("physics");
  assert.match(wordsOn(card), /-# Picture below: Velocity–time graph/);
  assert.equal(card.embeds[0]!.image!.url, "https://example.test/fixtures/van-velocity-time.png");
  await maya.press(card, "Report");
  await maya.choose(card, "OTHER");
  assert.match(wordsOn(card), /You can still answer/);

  service.faults.push("timeout", "timeout", "timeout");
  await maya.press(card, "C");
  assert.match(wordsOn(card), /Your answer, C, is safe/);
  await maya.press(card, "Try again");
  const words = spaces(wordsOn(card));
  assert.match(
    words,
    /30 m ❌ your answer\n\*\*D\*\* 42 m ✅ correct answer[\s\S]*Why not C[\s\S]*Working/,
  );
  assert.doesNotMatch(words, /safe to send|You can still answer|Checking/);
  assert.equal(words.match(/Picture below/g)!.length, 1);
  await maya.press(card, "Finish");
  assert.match(wordsOn(card), /Done for now/);
  assert.equal(card.embeds[0]!.image!.url, "https://example.test/fixtures/van-velocity-time.png");
});

test("the bot works in a server it hasn't cached", async () => {
  const { service, maya, sam } = createWorld({}, { cached: false });
  service.privateStock = [CABLE_CAR];
  const card = await maya.command("physics");
  await maya.press(card, "B");
  assert.match(wordsOn(card), /your answer/);
  assert.match(wordsOn(await sam.command("challenge")), /Preview/);
});

test("every component a student sees fits the design's button rules", async () => {
  const { maya, post } = createWorld();
  const card = await post();
  const result = await maya.press(card, "B");
  for (const message of [card, result]) {
    const rows = flatten(message.components).filter(({ type }) => type === ComponentType.ActionRow);
    assert.ok(rows.length >= 1 && rows.length <= 2);
    for (const row of rows) assert.ok("components" in row && row.components.length <= 4);
  }
});
