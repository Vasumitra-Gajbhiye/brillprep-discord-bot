import assert from "node:assert/strict";
import { test } from "node:test";
import { makeId, parseId } from "../src/discord/ids";
import { bindUnits, escapeMarkdown, plain, unescapeMarkdown } from "../src/discord/text";
import { describeError } from "../src/log";
import { loadConfig } from "../src/config";

const show = (text: string) => bindUnits(text).replaceAll("\u00a0", "~");

test("a value stays on the same line as its unit", () => {
  const cases = {
    "from 14 m s⁻¹ to 6 m s⁻¹ in 5.0 s.": "from 14~m~s⁻¹ to 6~m~s⁻¹ in 5.0~s.",
    "2.1 × 10¹¹ Pa": "2.1 × 10¹¹~Pa",
    "9.81 N kg⁻¹": "9.81~N~kg⁻¹",
    "a torque of 5 N m acts": "a torque of 5~N~m acts",
    "4200 J kg⁻¹ K⁻¹": "4200~J~kg⁻¹~K⁻¹",
    "velocity / m s⁻¹": "velocity / m~s⁻¹",
    "3.0 cm³ of water, 20 °C, 5 kΩ, 6 µF, 40 %": "3.0~cm³ of water, 20~°C, 5~kΩ, 6~µF, 40~%",
    // Words that only start like a unit, and letters that name things.
    "after 5 minutes, 3 moles and 2 cars": "after 5 minutes, 3 moles and 2 cars",
    "for 3.0 s A car": "for 3.0~s A car",
    "Average speed = (14 + 6) ÷ 2 = 10 m s⁻¹.": "Average speed = (14 + 6) ÷ 2 = 10~m~s⁻¹.",
  };
  for (const [before, after] of Object.entries(cases)) assert.equal(show(before), after);
});

test("binding units changes spaces and nothing else", () => {
  const text = "It covers 60 m in 5.0 s and is then moving at 16 m s⁻¹.";
  assert.equal(bindUnits(text).replaceAll("\u00a0", " "), text);
});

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
  assert.equal(plain("½ × 9.81 × 3.0² = 44.1 m"), "½ × 9.81 × 3.0² = 44.1\u00a0m");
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
