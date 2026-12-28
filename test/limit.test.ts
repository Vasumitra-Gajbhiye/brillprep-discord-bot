/** Having no questions left today, and the way to the website from there. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { buttonsOn, linksOn, wordsOn } from "./support/fake-discord";
import { errors, lesson, progress, responses, type Fault } from "./support/fake-service";
import { createWorld } from "./support/world";

const SITE = "https://brillprep.com";
const SITE_BUTTON = "Practise on BrillPrep";
const WEB = { label: "Try a graph on BrillPrep", url: "https://example.test/sample/motion-graph" };
const RESETS = "2030-01-08T00:00:00.000Z";

const KEEP_GOING =
  "More unlock here at <t:1894060800:t>. You can keep practising at brillprep.com now.";
const LAST = `**That was today's last question. Thanks for practising!**\n${KEEP_GOING}`;
const NONE_LEFT = `**You've done today's questions. Nice work!**\n${KEEP_GOING}`;
const PROMPT = /brillprep\.com|last question|Nice work/;

const answered = (
  remaining: number,
  { counted = true, limit = 3, ...over }: Record<string, unknown> = {},
): Fault => ({
  status: 200,
  body: {
    data: {
      result: {
        ...responses.wrongWithNote.data.result,
        actions: ["working", "report", "finish"],
        allowance: { limit, remaining, resetsAt: RESETS, counted },
        ...over,
      },
    },
  },
});

const refused = (continuation?: object): Fault => {
  const { status, body } = errors.dailyLimit;
  const details = { ...body.error.details, continuation };
  return { status, body: { error: { ...body.error, details } } };
};

for (const messageFormat of ["layout", "embed"] as const) {
  for (const continuation of [undefined, WEB]) {
    const { label, url } = continuation ?? { label: SITE_BUTTON, url: SITE };
    const how = `${messageFormat}, ${continuation ? "the service's link" : "the bot's own link"}`;

    test(`the last answer of the day leads to the website (${how})`, async () => {
      const { service, maya } = createWorld({ messageFormat });
      const card = await maya.command("physics");
      const web = continuation && {
        actions: ["web", "working", "report", "finish"],
        continuation,
      };
      service.faults.push(answered(0, web));
      await maya.press(card, "B");
      assert.ok(wordsOn(card).includes(LAST));
      assert.match(wordsOn(card), /Working/);
      assert.deepEqual(buttonsOn(card), [label, "Report", "Finish"]);
      assert.deepEqual(linksOn(card), [url]);
    });

    test(`/physics with none left leads to the website (${how})`, async () => {
      const { service, maya } = createWorld({ messageFormat });
      service.faultFor = (path) => (path === "/cards" ? refused(continuation) : undefined);
      const limit = await maya.command("physics");
      assert.equal(wordsOn(limit), NONE_LEFT);
      assert.deepEqual(buttonsOn(limit), [label, "Done"]);
      assert.deepEqual(linksOn(limit), [url]);
      assert.equal(limit.onlyFor, maya.id);
    });

    test(`Next question with none left leads to the website (${how})`, async () => {
      const { service, maya } = createWorld({ messageFormat });
      const card = await maya.command("physics");
      service.faults.push(answered(1, { actions: ["practice", "working", "report", "finish"] }));
      await maya.press(card, "B");
      service.faults.push(refused(continuation));
      const limit = await maya.press(card, "Next question");
      assert.equal(wordsOn(limit), NONE_LEFT);
      assert.deepEqual(linksOn(limit), [url]);
      // The result above it keeps its working.
      assert.match(wordsOn(card), /Working/);
      assert.deepEqual(buttonsOn(card), ["Report", "Finish"]);
    });

    test(`answering an open card with none left leads to the website (${how})`, async () => {
      const { service, maya } = createWorld({ messageFormat });
      const card = await maya.command("physics");
      service.faults.push(refused(continuation));
      const limit = await maya.press(card, "B");
      assert.equal(wordsOn(limit), NONE_LEFT);
      assert.deepEqual(linksOn(limit), [url]);
    });
  }

  test(`/me with none left mentions the website, and otherwise doesn't (${messageFormat})`, async () => {
    const { service, maya } = createWorld({ messageFormat });
    const { data } = progress.meWithHistory;
    const some = await maya.command("me");
    assert.doesNotMatch(wordsOn(some), PROMPT);
    assert.deepEqual(linksOn(some), []);

    service.me = { ...data, openCard: null, allowance: { ...data.allowance, remaining: 0 } };
    const none = await maya.command("me");
    assert.ok(wordsOn(none).replace("\n\n", "\n").includes(`**Your practice**\n${NONE_LEFT}`));
    assert.match(wordsOn(none), /Motion · Correct/);
    assert.deepEqual(buttonsOn(none), [SITE_BUTTON, "Done"]);
    assert.deepEqual(linksOn(none), [SITE]);
  });

  test(`/physics with none left still offers a free check first (${messageFormat})`, async () => {
    const { service, maya } = createWorld({ messageFormat });
    const { data } = lesson.meWithDueCheck;
    service.me = { ...data, allowance: { ...data.allowance, remaining: 0, resetsAt: RESETS } };
    const offer = await maya.command("physics");
    assert.match(wordsOn(offer), /^\*\*Your motion check is ready\.\*\*[\s\S]*It's free/);
    assert.ok(wordsOn(offer).endsWith(NONE_LEFT));
    assert.deepEqual(buttonsOn(offer), ["Try the motion check", SITE_BUTTON, "Done"]);
    assert.deepEqual(linksOn(offer), [SITE]);
  });

  test(`an answer with questions left, or a free one, has no prompt (${messageFormat})`, async () => {
    const { service, maya } = createWorld({ messageFormat });
    for (const reply of [answered(2), answered(1), answered(0, { counted: false })]) {
      const card = await maya.command("physics");
      service.faults.push(reply);
      await maya.press(card, "B");
      assert.match(wordsOn(card), /Working/);
      assert.doesNotMatch(wordsOn(card), PROMPT);
      assert.deepEqual(linksOn(card), []);
    }
  });
}

test("the last answer keeps every way forward it is given, and fits in one row", async () => {
  const { service, maya } = createWorld();
  const card = await maya.command("physics");
  const { dueCheck } = lesson.challengeOnceTheCheckIsDue.data.result;
  const actions = ["check", "guessed", "report", "finish"];
  service.faults.push(answered(0, { actions, dueCheck }));
  await maya.press(card, "B");
  assert.deepEqual(buttonsOn(card), [
    "Try the motion check",
    "I guessed",
    SITE_BUTTON,
    "Report",
    "Finish",
  ]);
});

test("a result opened again at the limit isn't called the last one", async () => {
  const { service, maya } = createWorld();
  const card = await maya.command("physics");
  service.faults.push(answered(0, { firstAnswer: false }));
  await maya.press(card, "B");
  assert.ok(wordsOn(card).includes(NONE_LEFT));
  assert.doesNotMatch(wordsOn(card), /last question/);
  assert.deepEqual(linksOn(card), [SITE]);
});

test("the words are the same whatever a server's limit is", async () => {
  const { service, maya } = createWorld();
  const card = await maya.command("physics");
  service.faults.push(answered(0, { limit: 10 }));
  await maya.press(card, "B");
  assert.ok(wordsOn(card).includes(LAST));
});

test("a limit without a time still leads to the website", async () => {
  const { service, maya } = createWorld();
  const { status, body } = errors.dailyLimit;
  const details = { reason: "DAILY_LIMIT" };
  service.faultFor = (path) =>
    path === "/cards" ? { status, body: { error: { ...body.error, details } } } : undefined;
  const limit = await maya.command("physics");
  assert.equal(
    wordsOn(limit),
    "**You've done today's questions. Nice work!**\nYou can keep practising at brillprep.com now.",
  );
  assert.deepEqual(linksOn(limit), [SITE]);
});
