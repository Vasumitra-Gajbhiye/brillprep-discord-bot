/** Everything after the first answer: another go, a check later on, and stopping. */
import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { ComponentType } from "discord.js";
import {
  buttonsOn,
  flatten,
  linksOn,
  optionsOn,
  wordsOn,
  type Message,
} from "./support/fake-discord";
import {
  CABLE_CAR,
  errors,
  GRAPH,
  lesson,
  lessonRequests,
  progress,
  RETRY,
  type Fault,
} from "./support/fake-service";
import { createWorld, type World } from "./support/world";

const spaces = (text: string) => text.replaceAll("\u00a0", " ").replaceAll("\u2003", " ");
const LETTERS = ["A", "B", "C", "D"];
const AGAIN = "Try another like this";
const CHECK = "Try the motion check";
const LEAD_REF = lesson.missedChallenge.data.result.cardRef;
const CHECK_REF = lesson.solvedCheck.data.result.cardRef;
const CHECK_CARD = { card: { ...CABLE_CAR, ref: CHECK_REF }, stock: "available" };
const NO_MATCH = /\*\*No more questions on this idea right now\.\*\* This isn't a limit, and noth/;

/** Nothing a student reads may keep count of the days they were away. */
const SHAMING = /\b(late|overdue|streak|missed|miss|away|welcome back|haven't|forgot|expired)\b/i;

const at = (time: string) => mock.timers.setTime(Date.parse(time));
const seconds = (time: string) => Date.parse(time) / 1000;
afterEach(() => mock.timers.reset());

function newLesson(...options: Parameters<typeof createWorld>) {
  mock.timers.enable({ apis: ["Date"], now: Date.parse("2030-01-07T15:00:00Z") });
  const world = createWorld(...options);
  const { service } = world;
  service.results.set(LEAD_REF, lesson.missedChallenge.data.result);
  service.results.set(RETRY.ref, lesson.solvedRetry.data.result);
  service.results.set(CHECK_REF, lesson.solvedCheck.data.result);
  service.matched.check = CHECK_CARD;
  return world;
}

const nextCalls = ({ service }: World) =>
  service.callsTo("/next").map(({ interactionId, actor, scope, ...asked }) => {
    assert.ok(interactionId && actor && scope);
    return asked;
  });

const result = (over: object, base: object = lesson.missedChallenge.data.result): Fault => ({
  status: 200,
  body: { data: { result: { ...base, ...over } } },
});

/* ------------------------------- one lesson ------------------------------- */

for (const [when, today, resets] of [
  ["three days later", "2030-01-10T09:00:00Z", "2030-01-11"],
  ["a month later", "2030-02-06T09:00:00Z", "2030-02-07"],
] as const) {
  for (const messageFormat of ["layout", "embed"] as const) {
    test(`a miss, another go and a check ${when} (${messageFormat})`, async () => {
      const world = newLesson({ messageFormat });
      const { discord, service, maya, post } = world;
      const shared = await post();
      const before = structuredClone(shared);

      const missed = await maya.press(shared, "B");
      assert.deepEqual(buttonsOn(missed), [AGAIN, "Report", "Finish"]);

      // The next question goes underneath. The working above it stays.
      const again = await maya.press(missed, AGAIN);
      assert.notEqual(again.id, missed.id);
      assert.equal(again.onlyFor, maya.id);
      assert.match(spaces(wordsOn(again)), /A velocity–time graph for a van/);
      assert.deepEqual(buttonsOn(again), [...LETTERS, "Report"]);
      assert.match(wordsOn(missed), /Why not B[\s\S]*Working/);
      assert.deepEqual(buttonsOn(missed), ["Report", "Finish"]);

      await maya.press(again, "D");
      assert.match(
        spaces(wordsOn(again)),
        /\+ ✅ Correct\n```\n\*\*D, 42 m\.\*\*\n+Earlier this caught you out\. This time you got it, on a new question\./,
      );
      assert.deepEqual(buttonsOn(again), ["Report", "Finish"]);
      await maya.press(again, "Finish");
      const ready = seconds("2030-01-10T00:00:00Z");
      assert.ok(
        wordsOn(again).includes(
          `-# Done for now. A fresh motion check will be ready from <t:${ready}:D>. No reminders. It will be here when you open practice.`,
        ),
      );
      assert.deepEqual(buttonsOn(again), []);

      const quiet = discord.calls.length;
      at(today);
      await discord.idle();
      assert.equal(discord.calls.length, quiet, "nothing is sent until they come back");

      service.me = {
        ...lesson.meWithDueCheck.data,
        allowance: { ...lesson.meWithDueCheck.data.allowance, resetsAt: `${resets}T00:00:00.000Z` },
      };
      const offer = await maya.command("physics");
      const met = seconds("2030-01-07T15:02:11Z");
      assert.equal(
        wordsOn(offer),
        `**Your motion check is ready.** One new question on something you met <t:${met}:R>. It's free and doesn't use today's questions.`,
      );
      assert.deepEqual(buttonsOn(offer), [CHECK, "Something new"]);

      const check = await maya.press(offer, CHECK);
      assert.equal(check.id, offer.id);
      assert.deepEqual(buttonsOn(check), [...LETTERS, "Report"]);
      await maya.press(check, "B");
      assert.ok(
        wordsOn(check).includes(
          `This caught you out on <t:${met}:D>. This time you got it, on a new question.`,
        ),
      );
      assert.deepEqual(buttonsOn(check), ["Report", "Finish"]);
      await maya.press(check, "Finish");
      assert.match(wordsOn(check), /-# Done for now\.(\n|$)/);

      // Three different questions, and the bot asked for nothing but the next one.
      assert.equal(new Set([LEAD_REF, RETRY.ref, CHECK_REF]).size, 3);
      assert.deepEqual(nextCalls(world), [
        { intent: "retry", cardRef: LEAD_REF },
        { intent: "check" },
      ]);
      for (const message of maya.sees()) assert.doesNotMatch(wordsOn(message), SHAMING);
      // Only the host's card is public, and it never changed.
      assert.deepEqual(shared, before);
      assert.equal(discord.calls.filter(({ path }) => path.startsWith("/channels")).length, 1);
    });
  }
}

test("Finish names a check that has become ready since", async () => {
  const { maya, post } = newLesson();
  const missed = await maya.press(await post(), "B");
  at("2030-01-14T09:00:00Z");
  await maya.press(missed, "Finish");
  assert.match(
    wordsOn(missed),
    /-# Done for now\. Your motion check is ready whenever you want it\.$/,
  );
});

test("Finish says less when the topic is too long for a button, and escapes it", async () => {
  const { service, maya, post } = newLesson();
  const card = await post();
  const from = "2030-01-10T00:00:00.000Z";
  const finish = async (topic: string) => {
    service.faults.push(result({ bookedCheck: { topic, from } }));
    const shown = await maya.press(card, "B");
    await maya.press(shown, "Finish");
    return wordsOn(shown).split("\n").at(-1)!;
  };
  assert.equal(await finish("é".repeat(60)), "-# Done for now.");
  assert.match(await finish("work, energy and power"), /A fresh work, energy and power check/);
  assert.match(await finish("*bold* – [x](y)"), /A fresh \\\*bold\\\* – \\\[x\\\]\(y\) check/);
});

/* ------------------------------- I guessed ------------------------------- */

test("a guess gets another question, and says who can see it", async () => {
  const world = newLesson();
  const { service, maya, post } = world;
  service.results.set(LEAD_REF, lesson.correctChallenge.data.result);
  const right = await maya.press(await post(), "C");
  assert.deepEqual(buttonsOn(right), ["I guessed", "Report", "Finish"]);
  assert.doesNotMatch(wordsOn(right), /guess/i);

  const card = await maya.press(right, "I guessed");
  assert.match(wordsOn(right), /-# Marked as a guess\. Only you can see that\.$/);
  assert.deepEqual(buttonsOn(right), ["Report", "Finish"]);
  assert.match(
    wordsOn(card),
    /^-# Thanks for saying\. Here's one more on the same idea\.\n-# 9702/,
  );
  assert.deepEqual(nextCalls(world), [{ intent: "retry", cardRef: LEAD_REF, guessed: true }]);
});

test("a confident answer never says or sends anything about guessing", async () => {
  const world = newLesson();
  const { service, maya, post } = world;
  service.results.set(LEAD_REF, lesson.correctChallenge.data.result);
  const right = await maya.press(await post(), "C");
  await maya.press(right, "Finish");
  assert.match(wordsOn(right), /-# Done for now\.$/);
  assert.doesNotMatch(wordsOn(right), /guess|check/i);
  assert.equal(world.service.callsTo("/next").length, 0);
});

test("a guess with no other question is still marked, and keeps its check", async () => {
  const { service, maya, post } = newLesson();
  service.results.set(LEAD_REF, lesson.correctChallenge.data.result);
  service.matched.retry = lesson.noMatch.data;
  const right = await maya.press(await post(), "C");
  const count = maya.sees().length;
  await maya.press(right, "I guessed");
  assert.equal(maya.sees().length, count);
  assert.match(wordsOn(right), /-# Marked as a guess\. Only you can see that\.$/);
  assert.doesNotMatch(wordsOn(right), NO_MATCH);
  await maya.press(right, "Finish");
  assert.match(wordsOn(right), /A fresh motion check will be ready from/);
});

test("a saved guess is still marked when the result is opened again", async () => {
  const { service, maya, post } = newLesson();
  service.results.set(LEAD_REF, { ...lesson.correctChallenge.data.result, guessed: true });
  assert.match(
    wordsOn(await maya.press(await post(), "C")),
    /-# Marked as a guess\. Only you can see that\./,
  );
});

/* ----------------------- no matched question, and limits ----------------------- */

test("no matched question: one honest line, no button left to press, nothing new sent", async () => {
  const { service, maya, post } = newLesson();
  service.matched.retry = lesson.noMatch.data;
  const missed = await maya.press(await post(), "B");
  const count = maya.sees().length;
  await maya.press(missed, AGAIN);
  assert.equal(maya.sees().length, count);
  assert.match(wordsOn(missed), NO_MATCH);
  assert.match(wordsOn(missed), /Why not B[\s\S]*Working/);
  assert.deepEqual(buttonsOn(missed), ["Report", "Finish"]);
  await maya.press(missed, "Finish");
  assert.match(wordsOn(missed), /A fresh motion check will be ready from/);
});

test("a check that has just gone is not promised again", async () => {
  const { service, maya, post } = newLesson();
  service.matched.check = { card: null, stock: "empty" };
  service.results.set(LEAD_REF, lesson.challengeOnceTheCheckIsDue.data.result);
  const seen = await maya.press(await post(), "A");
  assert.deepEqual(buttonsOn(seen), [CHECK, "Report", "Finish"]);
  await maya.press(seen, CHECK);
  assert.match(wordsOn(seen), NO_MATCH);
  await maya.press(seen, "Finish");
  assert.match(wordsOn(seen), /-# Done for now\.$/);

  service.me = lesson.meWithDueCheck.data;
  const offer = await maya.command("physics");
  await maya.press(offer, CHECK);
  assert.match(wordsOn(offer), NO_MATCH);
  assert.deepEqual(buttonsOn(offer), ["Done"]);
});

test("a waiting check is named after Finish too", async () => {
  const { service, maya, post } = newLesson();
  at("2030-01-10T09:00:00Z");
  service.results.set(LEAD_REF, lesson.challengeOnceTheCheckIsDue.data.result);
  const seen = await maya.press(await post(), "A");
  await maya.press(seen, "Finish");
  assert.match(wordsOn(seen), /Your motion check is ready whenever you want it\.$/);
});

test("a way forward is taken once, however fast it is pressed", async () => {
  const world = newLesson();
  const { discord, maya, post } = world;
  const missed = await maya.press(await post(), "B");
  maya.tap(missed, AGAIN);
  maya.tap(missed, AGAIN);
  await discord.idle();
  assert.equal(nextCalls(world).length, 1);
  assert.deepEqual(buttonsOn(missed), ["Report", "Finish"]);
});

test("the buttons lock while the next question is fetched", async () => {
  const { discord, service, maya, post } = newLesson();
  const missed = await maya.press(await post(), "B");
  service.hold();
  maya.tap(missed, AGAIN);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(buttonsOn(missed), [`(${AGAIN})`, "(Report)", "(Finish)"]);
  service.release();
  await discord.idle();
  assert.deepEqual(buttonsOn(missed), ["Report", "Finish"]);
});

test("a question that can't be fetched leaves the result as it was", async () => {
  const { service, maya, post } = newLesson();
  const missed = await maya.press(await post(), "B");
  const words = wordsOn(missed);
  service.outage = "timeout";
  const why = await maya.press(missed, AGAIN);
  assert.match(wordsOn(why), /Couldn't get a question just now\.\*\* Nothing was used up\./);
  assert.equal(wordsOn(missed), words);
  assert.deepEqual(buttonsOn(missed), [AGAIN, "Report", "Finish"]);
  service.outage = null;
  assert.deepEqual(buttonsOn(await maya.press(missed, AGAIN)), [...LETTERS, "Report"]);
});

test("a pause stops the next question and leaves the result", async () => {
  const { service, maya, post } = newLesson();
  const missed = await maya.press(await post(), "B");
  service.outage = "paused";
  const why = await maya.press(missed, AGAIN);
  assert.match(wordsOn(why), /Practice is paused here for now\.\*\* Your past results are saved\./);
  assert.match(wordsOn(missed), /Why not B[\s\S]*Working/);
});

test("a withdrawal takes the result away, not just the button", async () => {
  const { service, maya, post } = newLesson();
  const missed = await maya.press(await post(), "B");
  service.outage = "itemWithdrawn";
  await maya.press(missed, AGAIN);
  assert.match(
    wordsOn(missed),
    /We've withdrawn this question to check it\.\*\* Nothing is counted/,
  );
  assert.doesNotMatch(wordsOn(missed), /Working/);
  assert.deepEqual(buttonsOn(missed), ["Start a fresh question"]);
});

/* ------------------------------ next question ------------------------------ */

const ALSO = { actions: ["practice", "working", "report", "finish"] };

test("Next question follows an ordinary answer until the day's last one", async () => {
  const world = newLesson();
  const { service, maya } = world;
  const card = await maya.command("physics");
  service.faults.push(result(ALSO));
  await maya.press(card, "B");
  assert.deepEqual(buttonsOn(card), ["Next question", "Report", "Finish"]);
  const next = await maya.press(card, "Next question");
  assert.notEqual(next.id, card.id);
  assert.deepEqual(buttonsOn(next), [...LETTERS, "Report"]);
  assert.deepEqual(nextCalls(world), [{ intent: "practice" }]);

  // The service leaves the action out once there is nothing to lead to.
  service.faults.push(result({ actions: ["working", "report", "finish"] }));
  await maya.press(next, "B");
  assert.deepEqual(buttonsOn(next), ["Report", "Finish"]);
});

test("Next question at the limit or with no stock says which one it was", async () => {
  const { service, maya } = newLesson();
  for (const [fault, words, buttons] of [
    ["dailyLimit", /You've done today's questions\. Nice work!/, ["Practise on BrillPrep", "Done"]],
    [
      { status: 200, body: { data: { card: null, stock: "empty" } } },
      /every question we have ready[\s\S]*This isn't a limit/,
      ["Done"],
    ],
  ] satisfies [Fault, RegExp, string[]][]) {
    const card = await maya.command("physics");
    service.faults.push(result(ALSO));
    await maya.press(card, "B");
    service.faults.push(fault);
    const why = await maya.press(card, "Next question");
    assert.match(wordsOn(why), words);
    assert.deepEqual(buttonsOn(why), buttons);
    assert.deepEqual(buttonsOn(card), ["Report", "Finish"]);
    assert.match(wordsOn(card), /Working/);
  }
});

/* ------------------------------ opening practice ------------------------------ */

test("Something new skips the check without a word about it", async () => {
  const world = newLesson();
  world.service.me = lesson.meWithDueCheck.data;
  const offer = await world.maya.command("physics");
  const card = await world.maya.press(offer, "Something new");
  assert.equal(card.id, offer.id);
  assert.match(wordsOn(card), /^-# 9702[\s\S]*The graph shows/);
  assert.deepEqual(nextCalls(world), [{ intent: "practice" }]);
});

test("the check is still offered when today's questions are done, in place of something new", async () => {
  const { service, maya } = newLesson();
  const { data } = lesson.meWithDueCheck;
  service.me = { ...data, allowance: { ...data.allowance, remaining: 0 } };
  const offer = await maya.command("physics");
  assert.deepEqual(buttonsOn(offer), [CHECK, "Practise on BrillPrep", "Done"]);
  await maya.press(offer, CHECK);
  assert.deepEqual(buttonsOn(offer), [...LETTERS, "Report"]);
});

test("an open question comes back before a check is offered", async () => {
  const { service, maya } = newLesson();
  service.me = { ...lesson.meWithDueCheck.data, openCard: GRAPH };
  service.privateStock = [{ ...GRAPH, resumed: true }];
  assert.match(wordsOn(await maya.command("physics")), /^-# You still have this one open\./);
});

test("/physics still works when the check can't be looked up, after one try", async () => {
  const { service, maya } = newLesson();
  service.faultFor = (path) => (path === "/me" ? "timeout" : undefined);
  assert.deepEqual(buttonsOn(await maya.command("physics")), [...LETTERS, "Report"]);
  assert.equal(service.callsTo("/me").length, 1);
});

/* ------------------------------ the web button ------------------------------ */

const WEB = {
  label: "Try a graph on BrillPrep",
  url: "https://example.test/sample/motion-graph?utm_source=discord&utm_campaign=motion_w1",
};

test("a link appears only when the service sends one, and survives every redraw", async () => {
  const { service, maya, post } = newLesson();
  const missed = await maya.press(await post(), "B");
  const again = await maya.press(missed, AGAIN);
  assert.deepEqual(linksOn(missed), []);
  service.results.set(RETRY.ref, {
    ...lesson.solvedRetry.data.result,
    actions: ["practice", "web", "working", "report", "finish"],
    continuation: WEB,
  });
  await maya.press(again, "D");
  const all = ["Next question", WEB.label, "Report", "Finish"];
  assert.deepEqual(buttonsOn(again), all);
  assert.deepEqual(linksOn(again), [WEB.url]);

  await maya.press(again, "Report");
  assert.deepEqual(buttonsOn(again), ["Next question", WEB.label, "Cancel", "Finish"]);
  await maya.press(again, "Cancel");
  assert.deepEqual(buttonsOn(again), all);
  await maya.press(again, "Next question");
  assert.deepEqual(buttonsOn(again), [WEB.label, "Report", "Finish"]);
  assert.deepEqual(linksOn(again), [WEB.url]);
  await maya.press(again, "Finish");
  assert.deepEqual(linksOn(again), []);
});

test("a link the service didn't offer as an action isn't shown", async () => {
  const { service, maya, post } = newLesson();
  service.results.set(LEAD_REF, { ...lesson.missedChallenge.data.result, continuation: WEB });
  assert.deepEqual(linksOn(await maya.press(await post(), "B")), []);
});

test("the limit and an empty shelf can offer the link as well", async () => {
  const { service, maya } = newLesson();
  const { status, body } = errors.dailyLimit;
  const details = { ...body.error.details, continuation: WEB };
  service.faultFor = (path) =>
    path === "/cards" ? { status, body: { error: { ...body.error, details } } } : undefined;
  const limit = await maya.command("physics");
  assert.deepEqual(buttonsOn(limit), [WEB.label, "Done"]);
  assert.deepEqual(linksOn(limit), [WEB.url]);

  service.faultFor = (path) =>
    path === "/cards"
      ? { status: 200, body: { data: { card: null, stock: "empty", continuation: WEB } } }
      : undefined;
  assert.deepEqual(buttonsOn(await maya.command("physics")), [WEB.label, "Done"]);
});

for (const url of ["http://example.test/a", "javascript:alert(1)", "https://", 7]) {
  test(`a link to ${url} is left out, and the result still arrives`, async () => {
    const { service, maya, post } = newLesson();
    const card = await post();
    const actions = ["retry", "web", "working", "report", "finish"];
    service.outage = result({ actions, continuation: { ...WEB, url } });
    const shown = await maya.press(card, "B");
    assert.deepEqual(buttonsOn(shown), [AGAIN, "Report", "Finish"]);
    assert.match(wordsOn(shown), /Why not B/);
  });
}

test("a result never has two ways forward, or more than four buttons", async () => {
  const { service, maya, post } = newLesson();
  const card = await post();
  const { dueCheck } = lesson.challengeOnceTheCheckIsDue.data.result;
  const actions = ["practice", "check", "retry", "guessed", "report", "finish"];
  service.faults.push(result({ actions, dueCheck }));
  const shown = await maya.press(card, "B");
  assert.deepEqual(buttonsOn(shown), [AGAIN, "I guessed", "Report", "Finish"]);
  const rows = flatten(shown.components).filter(({ type }) => type === ComponentType.ActionRow);
  assert.equal(rows.length, 1);
});

/* ----------------------------------- /me ----------------------------------- */

const me = async (world: World, data: object): Promise<Message> => {
  world.service.me = data as Record<string, unknown>;
  return world.maya.command("me");
};
const FOOT = "-# Only you can see this · /forget deletes your practice records";

test("/me for someone new is short, private and has nothing to live up to", async () => {
  const world = newLesson();
  const panel = await me(world, progress.meNewStudent.data);
  const resets = seconds("2030-01-08T00:00:00Z");
  assert.equal(
    wordsOn(panel),
    [
      "**Your practice**",
      `3 of 3 left today · more at <t:${resets}:t>`,
      "Nothing here yet. Your results will be here once you answer a question.",
      FOOT,
    ].join("\n"),
  );
  assert.deepEqual(buttonsOn(panel), ["Done"]);
  assert.equal(panel.onlyFor, world.maya.id);
  assert.equal(world.leo.sees().length, 0);
});

for (const messageFormat of ["layout", "embed"] as const) {
  test(`/me lists results, and opens one underneath (${messageFormat})`, async () => {
    const world = newLesson({ messageFormat });
    at("2030-01-09T16:00:00Z");
    const { service, maya } = world;
    const history = progress.meWithHistory.data;
    const [withdrawn, right] = history.recent;
    const recent = [
      withdrawn,
      right,
      { ...right!, cardRef: LEAD_REF, correct: false, selected: "B" },
      { ...right!, cardRef: RETRY.ref, guessed: true },
    ];
    const panel = await me(world, { ...history, recent });
    const when = `<t:${seconds("2030-01-07T15:02:11Z")}:R>`;
    const words = wordsOn(panel);
    assert.ok(words.includes(`Withdrawn · <t:${seconds("2030-01-07T15:03:11Z")}:R>`));
    assert.ok(
      words.includes(
        [
          `Motion · Correct · ${when}`,
          `Motion · Not quite · ${when}`,
          `Motion · Correct, marked as a guess · ${when}`,
        ].join("\n"),
      ),
    );
    // A withdrawn result can't be opened, so the menu doesn't offer it.
    assert.deepEqual(optionsOn(panel), [
      "Motion · Correct · 2 days ago",
      "Motion · Not quite · 2 days ago",
      "Motion · Correct, marked as a guess · 2 days ago",
    ]);
    assert.deepEqual(buttonsOn(panel), ["Continue your question", "Done"]);

    // Any answer they gave can be read back, never given again.
    await maya.press(await world.post(), "B");
    const opened = await maya.choose(panel, LEAD_REF);
    assert.notEqual(opened.id, panel.id);
    assert.equal(opened.onlyFor, maya.id);
    assert.match(wordsOn(opened), /Not quite\n```\n\*\*It's C[\s\S]*Working/);
    assert.equal(service.callsTo("/results").at(-1)!.cardRef, LEAD_REF);
    assert.equal(wordsOn(panel), words);
    assert.equal(optionsOn(panel).length, 3);

    await maya.press(panel, "Done");
    assert.match(wordsOn(panel), /Motion · Correct[\s\S]*Done for now\./);
    assert.deepEqual(buttonsOn(panel), []);
  });
}

test("/me offers a waiting check, and says when today's questions are done", async () => {
  const world = newLesson();
  const { data } = lesson.meWithDueCheck;
  const panel = await me(world, { ...data, allowance: { ...data.allowance, remaining: 0 } });
  assert.match(wordsOn(panel), /^\*\*Your practice\*\*\n\*\*You've done today's questions\./);
  assert.match(wordsOn(panel), /Your motion check is ready\.\*\* One new question/);
  assert.deepEqual(buttonsOn(panel), [CHECK, "Practise on BrillPrep", "Done"]);
  assert.doesNotMatch(wordsOn(panel), SHAMING);
  const check = await world.maya.press(panel, CHECK);
  assert.deepEqual(buttonsOn(check), [...LETTERS, "Report"]);

  const both = await me(world, { ...data, openCard: GRAPH });
  assert.deepEqual(buttonsOn(both), [CHECK, "Continue your question", "Done"]);
  await world.maya.press(both, "Continue your question");
  assert.deepEqual(nextCalls(world), [{ intent: "check" }, { intent: "practice" }]);
});

test("/me and a result from it can be tried again", async () => {
  const world = newLesson();
  const { service, maya } = world;
  service.outage = "timeout";
  const failed = await me(world, lesson.meWithDueCheck.data);
  assert.match(wordsOn(failed), /Couldn't open your practice just now\.\*\* Nothing was lost\./);
  service.outage = null;
  const panel = await maya.press(failed, "Try again");
  assert.equal(panel.id, failed.id);

  await maya.press(await world.post(), "B");
  service.outage = "timeout";
  const notice = await maya.choose(panel, LEAD_REF);
  assert.match(wordsOn(notice), /Couldn't open your result just now/);
  service.outage = null;
  assert.match(wordsOn(await maya.press(notice, "Try again")), /Not quite/);
  assert.match(wordsOn(panel), /Your practice/);
});

/* --------------------------------- /forget --------------------------------- */

test("/forget deletes nothing until it is confirmed", async () => {
  const { service, maya } = newLesson();
  const ask = await maya.command("forget");
  assert.equal(
    wordsOn(ask),
    "**Delete your practice records?** This deletes your answers, results and today's count, for every server. Reports you sent stay, without anything that links them to you. Messages already in a channel stay there. This can't be undone.",
  );
  assert.deepEqual(buttonsOn(ask), ["Delete my records", "Keep them"]);
  assert.equal(ask.onlyFor, maya.id);
  await maya.press(ask, "Keep them");
  assert.equal(wordsOn(ask), "Nothing was deleted.");
  assert.deepEqual(buttonsOn(ask), []);
  assert.equal(service.calls.length, 0);

  const sure = await maya.command("forget");
  await maya.press(sure, "Delete my records");
  assert.match(wordsOn(sure), /^\*\*Your practice records are deleted\.\*\* If you practise again/);
  assert.deepEqual(buttonsOn(sure), []);
  assert.deepEqual(
    service.calls.map(({ path, body }) => [path, body.actor]),
    [["/forget", { discordUserId: maya.id }]],
  );
});

for (const fault of ["timeout", "unauthorized", "rateLimited"] as const) {
  test(`/forget never claims records are gone without knowing (${fault})`, async () => {
    const { service, maya } = newLesson();
    const ask = await maya.command("forget");
    service.outage = fault;
    await maya.press(ask, "Delete my records");
    assert.match(wordsOn(ask), /^\*\*Couldn't confirm that just now\.\*\* Your records may still/);
    service.outage = null;
    await maya.press(ask, "Try again");
    assert.match(wordsOn(ask), /Your practice records are deleted/);
  });
}

/* --------------------------------- the rules --------------------------------- */

test("the bot's requests have the agreed shape, and no way to say something is free", async () => {
  const world = newLesson();
  const { service, maya, post } = world;
  service.me = lesson.meWithDueCheck.data;
  const missed = await maya.press(await post(), "B");
  await maya.press(missed, AGAIN);
  await maya.press(await maya.command("me"), CHECK);
  await maya.press(await maya.command("physics"), "Something new");
  await maya.press(await maya.command("forget"), "Delete my records");
  service.results.set(LEAD_REF, lesson.correctChallenge.data.result);
  const right = await maya.press(world.discord.messages.find((m) => m.onlyFor === null)!, "C");
  await maya.press(right, "I guessed");

  const shape = (body: object) => ({ ...body, interactionId: "", actor: "", scope: "" });
  const agreed = Object.values(lessonRequests).map(({ path, body }) =>
    JSON.stringify([path.replace("/api/discord/v1", ""), shape(body)], null, 1),
  );
  const sent = service.calls
    .filter(({ path }) => ["/next", "/me", "/forget"].includes(path))
    .map(({ path, body }) => JSON.stringify([path, shape(body)], null, 1));
  assert.deepEqual([...new Set(sent)].sort(), [...agreed].sort());
  for (const { body } of service.calls) {
    assert.doesNotMatch(JSON.stringify(body), /exempt|free|limit|allowance|counted/i);
  }
});
