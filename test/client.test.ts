import assert from "node:assert/strict";
import { test } from "node:test";
import { createPracticeApi } from "../src/api/client";
import {
  errors,
  FakeService,
  lesson,
  progress,
  requests,
  responses,
  type Fault,
} from "./support/fake-service";

const REF = "Syn0LeadTram0000000001";
const student = {
  interactionId: "900000000000000003",
  actor: { discordUserId: "100000000000000001" },
  scope: { guildId: "200000000000000001", channelId: "300000000000000001" },
};
const host = {
  ...student,
  actor: { ...student.actor, roleIds: ["400000000000000001"], canManageGuild: false },
};

function setup(...faults: Fault[]) {
  const service = new FakeService();
  service.faults.push(...faults);
  const logs: string[] = [];
  const log = (event: string, fields = {}) => void logs.push(JSON.stringify({ event, ...fields }));
  const api = createPracticeApi({
    apiUrl: "https://service.test",
    serviceKey: "synthetic-service-key",
    log: { info: log, warn: log, error: log },
    fetch: service.fetch,
    sleep: service.sleep,
  });
  return { service, api, logs };
}

test("every request matches the agreed shape", async () => {
  const { service, api } = setup();
  await api.previewCard({ ...host, interactionId: requests.createSharedCard.body.interactionId });
  const opening = { ...host, interactionId: requests.openCard.body.interactionId };
  await api.openCard(opening, REF);
  await api.attachMessage(opening, REF, "500000000000000001");
  await api.answer(student, REF, "B");
  await api.result({ ...student, interactionId: requests.readResult.body.interactionId }, REF);
  await api.report(
    { ...student, interactionId: requests.report.body.interactionId },
    REF,
    "INCORRECT_ANSWER",
  );
  const expected = [
    requests.createSharedCard,
    requests.openCard,
    requests.attachMessage,
    requests.answer,
    requests.readResult,
    requests.report,
  ];
  assert.deepEqual(
    service.calls.map(({ path, body }) => ({ path: `/api/discord/v1${path}`, body })),
    expected,
  );
  for (const { headers } of service.calls) {
    assert.equal(headers.get("authorization"), "Bearer synthetic-service-key");
  }
});

for (const fault of ["timeout", "html", "wrongShape", "serverError"] as const) {
  test(`${fault}: tries twice more with the same interaction, then gives up`, async () => {
    const once = setup(fault);
    assert.equal((await once.api.answer(student, REF, "B")).ok, true);

    const always = setup(fault, fault, fault, fault);
    assert.deepEqual(await always.api.answer(student, REF, "B"), {
      ok: false,
      problem: { reason: "FAILED" },
    });
    assert.equal(always.service.calls.length, 3);
    assert.equal(new Set(always.service.calls.map(({ body }) => JSON.stringify(body))).size, 1);
  });
}

test("a glance at their practice is tried once", async () => {
  const { service, api } = setup("timeout");
  assert.equal((await api.glance(student)).ok, false);
  assert.equal(service.calls.length, 1);
  assert.equal((await api.glance(student)).ok, true);
});

test("every example of a result, a card and /me can be read, with its extras", async () => {
  const { service, api } = setup();
  let read = 0;
  const send = (body: unknown) => {
    read += 1;
    service.faults.push({ status: 200, body });
  };
  for (const example of Object.values({ ...responses, ...progress, ...lesson })) {
    if (!("data" in example)) continue;
    const { data } = example;
    if ("result" in data) {
      send(example);
      const reply = await api.answer(student, REF, "B");
      assert.ok(reply.ok);
      const sent = data.result as Record<string, unknown>;
      for (const extra of ["guessed", "comparison", "bookedCheck", "dueCheck", "continuation"]) {
        assert.deepEqual((reply.data.result as Record<string, unknown>)[extra], sent[extra], extra);
      }
    } else if ("recent" in data) {
      send(example);
      assert.ok((await api.me(student)).ok);
    } else if ("stock" in data) {
      send(example);
      assert.ok((await api.next(student, { intent: "practice" })).ok);
    }
  }
  assert.equal(service.faults.length, 0);
  assert.equal(service.calls.length, read, "each one was read the first time");
});

test("an extra that can't be read is left out, not the result with it", async () => {
  const { result } = lesson.challengeOnceTheCheckIsDue.data;
  const broken = {
    ...result,
    guessed: "yes",
    comparison: {},
    bookedCheck: { topic: "", from: "soon" },
    dueCheck: null,
    continuation: { label: "x".repeat(81), url: "https://example.test" },
  };
  const { service, api } = setup({ status: 200, body: { data: { result: broken } } });
  const read = await api.answer(student, REF, "B");
  assert.ok(read.ok);
  assert.equal(service.calls.length, 1, "read the first time, not on a second try");
  const { guessed, comparison, bookedCheck, dueCheck, continuation } = read.data.result;
  assert.deepEqual(
    [guessed, comparison, bookedCheck, dueCheck, continuation],
    Array(5).fill(undefined),
  );
});

test("asked to slow down: waits as long as it was told, once", async () => {
  const { service, api } = setup("rateLimited", "rateLimited");
  const outcome = await api.answer(student, REF, "B");
  assert.equal(!outcome.ok && outcome.problem.reason, "TOO_FAST");
  assert.deepEqual(service.waited, [10_000]);
  assert.equal(service.calls.length, 2);
});

test("a refusal is final, and carries only what the message needs", async () => {
  for (const [name, { body }] of Object.entries(errors)) {
    if (name === "rateLimited") continue;
    const { service, api } = setup(name as keyof typeof errors);
    const outcome = await api.answer(student, REF, "B");
    assert.equal(service.calls.length, 1, name);
    const reason = "details" in body.error ? body.error.details.reason : "UNAVAILABLE";
    assert.equal(!outcome.ok && outcome.problem.reason, reason);
  }
});

test("a question whose picture can't be shown is treated as broken", async () => {
  const card = responses.retryCard.data.card;
  for (const broken of [{ url: "http://example.test/a.png" }, { alt: "" }]) {
    const stem = card.stem.map((line) => (line.type === "image" ? { ...line, ...broken } : line));
    const reply = { status: 200, body: { data: { card: { ...card, stem }, stock: "available" } } };
    const { api } = setup(reply, reply, reply);
    assert.equal((await api.privateCard(student)).ok, false);
  }
});

test("logs hold no ID, card or answer", async () => {
  const { api, logs } = setup("unauthorized", "html", "timeout");
  await api.answer(student, REF, "B");
  await api.answer(student, REF, "B");
  assert.equal(logs.length, 3);
  assert.doesNotMatch(logs.join(), /\d{17}|Syn0|selected|service-key/);
});
