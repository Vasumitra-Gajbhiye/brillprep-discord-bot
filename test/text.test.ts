import assert from "node:assert/strict";
import { test } from "node:test";
import { makeId, parseId } from "../src/discord/ids";
import { escapeMarkdown, unescapeMarkdown } from "../src/discord/text";
import { describeError } from "../src/log";
import { loadConfig } from "../src/config";

test("service text is never read as markdown", () => {
  const cases = {
    "e_Y/e_X": "e\\_Y/e\\_X",
    "|v| and ||hidden||": "\\|v\\| and \\|\\|hidden\\|\\|",
    "2*3*4 `x` ~y~": "2\\*3\\*4 \\`x\\` \\~y\\~",
    "[a](https://example.test) <@123>": "\\[a\\](https://example.test) \\<@123>",
    "# one\n> two\n- three\n4. four\n-# five": "\\# one\n\\> two\n\\- three\n4\\. four\n\\-# five",
    "5.0 s and a < b": "5.0 s and a \\< b",
  };
  for (const [before, after] of Object.entries(cases)) {
    assert.equal(escapeMarkdown(before), after);
    assert.equal(unescapeMarkdown(after), before);
  }
  const maths = "½ × 9.81 × 3.0² = 44.1\u00a0m, at 6\u00a0m\u00a0s⁻¹";
  assert.equal(escapeMarkdown(maths), maths);
});

test("button IDs carry a verb and a card, and old ones are recognised as old", () => {
  const ref = "Syn0LeadTram0000000001";
  assert.equal(makeId("answer", ref, "B"), `bp1:a:${ref}:B`);
  assert.deepEqual(parseId(`bp1:a:${ref}:B`), { verb: "answer", ref, extra: "B" });
  assert.deepEqual(parseId("bp1:n"), { verb: "fresh", ref: "", extra: "" });
  for (const id of ["question_1_A", "bp1:a", "bp1:zz", `bp2:a:${ref}:B`, "bp1:a:short:B"]) {
    assert.equal(parseId(id), null, id);
  }
});

test("a logged error leaves out the request it came from", () => {
  const error = Object.assign(new Error("secret text"), {
    code: 50035,
    status: 400,
    url: "https://discord.test/webhooks/1/interaction-token",
    requestBody: { json: "answer" },
  });
  const { where, ...rest } = describeError(error);
  assert.deepEqual(rest, { error: "Error", code: 50035, status: 400 });
  assert.match(String(where), /^text\.test\.ts:\d+$/);
});

test("settings are checked before anything starts", () => {
  const env = {
    DISCORD_TOKEN: "t",
    DISCORD_SERVICE_KEY: "k",
    BRILLPREP_API_URL: "https://service.test/",
  };
  assert.deepEqual(loadConfig(env), {
    discordToken: "t",
    serviceKey: "k",
    apiUrl: "https://service.test",
    messageFormat: "layout",
    privateResult: "replace",
  });
  assert.throws(() => loadConfig({ ...env, DISCORD_SERVICE_KEY: " " }), /DISCORD_SERVICE_KEY/);
  assert.throws(() => loadConfig({ ...env, BRILLPREP_API_URL: "http://service.test" }), /https/);
  assert.throws(() => loadConfig({ ...env, MESSAGE_FORMAT: "fancy" }), /MESSAGE_FORMAT/);
});
