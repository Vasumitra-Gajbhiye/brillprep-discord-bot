/** Right is green and wrong is red, in both formats, and never by colour alone. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { ComponentType } from "discord.js";
import { linksOn, optionsOn, wordsOn, type Message } from "./support/fake-discord";
import { GRAPH, lesson, progress, RETRY, responses } from "./support/fake-service";
import { createWorld } from "./support/world";

const GREEN = 0x1f8b4c;
const RED = 0xda373c;
const CORRECT = "```diff\n+ ✅ Correct\n```\n**";
const NOT_QUITE = "```diff\n- ❌ Not quite\n```\n**It's ";

/** The bar down the side of a message, however it was sent. */
function accentOf({ components, embeds }: Message): number | undefined {
  const box = components.find(({ type }) => type === ComponentType.Container);
  return box?.type === ComponentType.Container ? (box.accent_color ?? undefined) : embeds[0]?.color;
}

function assertVerdict(message: Message, correct: boolean): void {
  const words = wordsOn(message);
  assert.equal(accentOf(message), correct ? GREEN : RED);
  assert.equal(words.split(correct ? CORRECT : NOT_QUITE).length, 2, words);
  assert.ok(!words.includes(correct ? NOT_QUITE : CORRECT));
  // The verdict is the only thing in a code block.
  assert.equal(words.split("```").length, 3);
}

const lines = (words: string, times: number) =>
  Array.from({ length: times }, (_, i) => ({ type: "text", text: `${i} ${words.repeat(20)}` }));

for (const messageFormat of ["layout", "embed"] as const) {
  test(`right is green and wrong is red (${messageFormat})`, async () => {
    const { maya, leo, post } = createWorld({ messageFormat });
    const shared = await post();
    assert.equal(accentOf(shared), undefined);
    assertVerdict(await maya.press(shared, "B"), false);
    assertVerdict(await leo.press(shared, "C"), true);

    const wrong = await maya.command("physics");
    assert.equal(accentOf(wrong), undefined);
    await maya.press(wrong, "C");
    assertVerdict(wrong, false);
    assert.match(wordsOn(wrong), /❌ your answer\n.*✅ correct answer/);

    const right = await leo.command("physics");
    await leo.press(right, "D");
    assertVerdict(right, true);
    assert.match(wordsOn(right), /✅ your answer, correct/);
  });

  test(`the verdict survives being redrawn from its own message (${messageFormat})`, async () => {
    for (const [letter, correct] of [
      ["C", false],
      ["D", true],
    ] as const) {
      const { maya } = createWorld({ messageFormat });
      const card = await maya.command("physics");
      await maya.press(card, letter);
      const before = wordsOn(card);
      await maya.press(card, "Report");
      assertVerdict(card, correct);
      await maya.press(card, "Cancel");
      assert.equal(wordsOn(card), before);
      await maya.press(card, "Report");
      await maya.choose(card, "OTHER");
      assertVerdict(card, correct);
      await maya.press(card, "Finish");
      assertVerdict(card, correct);
    }
  });

  test(`results opened from /me have the same colours (${messageFormat})`, async () => {
    const { service, maya, post } = createWorld({ messageFormat });
    const missed = lesson.missedChallenge.data.result;
    service.results.set(missed.cardRef, missed);
    service.results.set(RETRY.ref, lesson.solvedRetry.data.result);
    const right = progress.meWithHistory.data.recent[1]!;
    service.me = {
      ...progress.meWithHistory.data,
      recent: [
        { ...right, cardRef: missed.cardRef, correct: false, selected: "B" },
        { ...right, cardRef: RETRY.ref },
      ],
    };
    await maya.press(await post(), "B");
    await maya.press(await maya.press(maya.latest(), "Try another like this"), "D");
    const panel = await maya.command("me");
    assert.equal(optionsOn(panel).length, 2);
    assertVerdict(await maya.choose(panel, missed.cardRef), false);
    assertVerdict(await maya.choose(panel, RETRY.ref), true);
  });

  test(`a wrong last answer of the day shows its verdict and the way on (${messageFormat})`, async () => {
    const { service, maya } = createWorld({ messageFormat });
    const allowance = {
      limit: 3,
      remaining: 0,
      resetsAt: "2030-01-08T00:00:00.000Z",
      counted: true,
    };
    const last = { ...responses.wrongWithNote.data.result, allowance };
    for (const over of [{}, { note: lines("note ", 14), summary: lines("step ", 25) }]) {
      const card = await maya.command("physics");
      service.faults.push({ status: 200, body: { data: { result: { ...last, ...over } } } });
      await maya.press(card, "B");
      const sent = maya.sees().slice(maya.sees().indexOf(card));
      for (const message of sent) assert.equal(accentOf(message), RED);
      const result = sent.find((message) => wordsOn(message).includes(NOT_QUITE))!;
      assertVerdict(result, false);
      assert.match(wordsOn(result), /It's C[\s\S]*Why not B[\s\S]*That was today's last question/);
      assert.deepEqual(linksOn(result), ["https://brillprep.com"]);
    }
  });

  test(`a result in several messages is one colour throughout (${messageFormat})`, async () => {
    const { service, maya, post } = createWorld({ messageFormat });
    const { result } = responses.wrongWithNote.data;
    const send = (over: object) =>
      service.faults.push({ status: 200, body: { data: { result: { ...result, ...over } } } });
    const shared = await post();

    send({ note: lines("note ", 16), summary: lines("step ", 25) });
    await maya.press(shared, "B");
    const [verdict, ...working] = maya.sees().filter(({ id }) => id !== shared.id);
    assertVerdict(verdict!, false);
    assert.ok(working.length >= 1);
    for (const message of working) assert.equal(accentOf(message), RED);

    service.privateStock = [{ ...GRAPH, stem: lines("word ", 24) }];
    const card = await maya.command("physics");
    send({ note: lines("note ", 20) });
    await maya.press(card, "B");
    // The question keeps its marks, and the verdict goes underneath.
    assert.match(wordsOn(card), /❌ your answer\n.*✅ correct answer/);
    assert.doesNotMatch(wordsOn(card), /Not quite/);
    assert.equal(accentOf(card), RED);
    const under = maya.sees().slice(maya.sees().indexOf(card) + 1);
    assertVerdict(under[0]!, false);
    for (const message of under) assert.equal(accentOf(message), RED);
  });
}
