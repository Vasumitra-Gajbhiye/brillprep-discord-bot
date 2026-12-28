import assert from "node:assert/strict";
import { test } from "node:test";
import { PermissionFlagsBits } from "discord.js";
import { commandDefinitions } from "../src/commands";
import { buttonsOn, HOST_ROLE, wordsOn, type Message } from "./support/fake-discord";
import { CABLE_CAR, LEAD } from "./support/fake-service";
import { createWorld, type World } from "./support/world";

const publicCards = ({ discord }: World) =>
  discord.messages.filter(({ onlyFor }) => onlyFor === null);

test("a preview is private, locked, and says so", async () => {
  const world = createWorld();
  const preview = await world.sam.command("challenge");
  assert.match(wordsOn(preview), /^\*\*Preview\.\*\* Nobody else sees anything until you post\./);
  assert.match(wordsOn(preview), /-# Only you see your result · BrillPrep Original$/);
  assert.deepEqual(buttonsOn(preview), [
    "(A)",
    "(B)",
    "(C)",
    "(D)",
    "Post to #physics-p1",
    "Swap question",
    "Cancel",
  ]);
  assert.equal(preview.onlyFor, world.sam.id);
  assert.equal(publicCards(world).length, 0);
});

test("posting opens the card first, then posts, then records the message", async () => {
  const world = createWorld();
  const { service, sam, post } = world;
  const card = await post();
  assert.deepEqual(
    service.callsTo("/cards/state").map(({ action, messageId }) => [action, messageId]),
    [
      ["open", undefined],
      ["attach", card.id],
    ],
  );
  const panel = sam.latest();
  assert.equal(
    wordsOn(sam.sees()[0]!),
    "**Posted to #physics-p1.** Students answer privately. You can't see who chose what.\nTo talk it through, start a thread on the question and put the working in spoilers.",
  );
  assert.deepEqual(buttonsOn(sam.sees()[0]!), ["Close card"]);
  assert.equal(panel.id, card.id);
  assert.deepEqual(buttonsOn(card), ["A", "B", "C", "D"]);
});

test("the service is told who the host is by Discord, not by the button", async () => {
  const { discord, service } = createWorld();
  const mentor = discord.person("100000000000000009", { roles: [HOST_ROLE] });
  await mentor.command("challenge");
  assert.deepEqual(service.callsTo("/cards")[0]!.actor, {
    discordUserId: mentor.id,
    roleIds: [HOST_ROLE],
    canManageGuild: false,
  });
  const admin = discord.person("100000000000000008", {
    permissions: PermissionFlagsBits.Administrator,
  });
  await admin.command("challenge");
  assert.equal(service.callsTo("/cards")[1]!.actor.canManageGuild, true);
});

test("pressing Post twice posts one card", async () => {
  const world = createWorld();
  const { discord, sam } = world;
  const preview = await sam.command("challenge");
  sam.tap(preview, "Post to #physics-p1");
  sam.tapId(preview, `bp1:hp:${LEAD.ref}`);
  await discord.idle();
  assert.equal(publicCards(world).length, 1);

  // Two copies of the bot, or a restart, can't share a memory. Discord's
  // nonce check covers that case.
  const copy = structuredClone(preview);
  copy.id = "500000000000099999";
  copy.replyTo = null;
  discord.messages.push(copy);
  sam.tapId(copy, `bp1:hp:${LEAD.ref}`);
  await discord.idle();
  assert.equal(publicCards(world).length, 1);
});

test("swapping previews another question, or says there isn't one", async () => {
  const { service, sam } = createWorld();
  service.sharedStock = [LEAD, CABLE_CAR];
  const preview = await sam.command("challenge");
  await sam.press(preview, "Swap question");
  assert.match(wordsOn(preview), /A cable car speeds up/);
  assert.doesNotMatch(wordsOn(preview), /only question/);
  await sam.press(preview, "Swap question");
  assert.match(wordsOn(preview), /This is the only question ready to post\./);
});

test("cancelling removes the preview, even when the service is down", async () => {
  const { discord, service, sam } = createWorld();
  const preview = await sam.command("challenge");
  service.outage = "timeout";
  sam.tap(preview, "Cancel");
  await discord.idle();
  assert.equal(discord.messages.length, 0);
});

test("a host with nothing to post, or no right to, is told", async () => {
  const { service, sam } = createWorld();
  service.sharedStock = [null];
  assert.match(wordsOn(await sam.command("challenge")), /every question we have ready/);
  service.faults.push("hostOnly");
  assert.equal(wordsOn(await sam.command("challenge")), "**Only a host can do this.**");
  service.outage = "timeout";
  const failed = await sam.command("challenge");
  assert.deepEqual(buttonsOn(failed), ["Try again", "Cancel"]);
});

test("missing permissions are named before the card opens", async () => {
  const world = createWorld();
  const { discord, service, sam } = world;
  const preview = await sam.command("challenge");
  discord.permissions = PermissionFlagsBits.ViewChannel;
  await sam.press(preview, "Post to #physics-p1");
  assert.match(wordsOn(preview), /can't post in #physics-p1 yet\.\*\* It needs: Send Messages\./);
  assert.equal(service.callsTo("/cards/state").length, 0);
  // Once that's fixed the same preview still posts.
  discord.permissions |= PermissionFlagsBits.SendMessages;
  await sam.press(preview, "Post to #physics-p1");
  assert.equal(publicCards(world).length, 1);
});

test("if the post fails, the card is closed again and nothing is public", async () => {
  const world = createWorld();
  const { discord, service, sam } = world;
  const preview = await sam.command("challenge");
  discord.fail = ({ path }) => (path.startsWith("/channels/") ? 403 : undefined);
  await sam.press(preview, "Post to #physics-p1");
  assert.deepEqual(
    service.callsTo("/cards/state").map(({ action }) => action),
    ["open", "close"],
  );
  assert.match(wordsOn(preview), /Couldn't post to #physics-p1/);
  assert.deepEqual(buttonsOn(preview), ["Swap question", "Cancel"]);
  assert.equal(publicCards(world).length, 0);
});

test("if the service can't open the card, the preview stays ready", async () => {
  const world = createWorld();
  const { service, sam } = world;
  const preview = await sam.command("challenge");
  service.faults.push("timeout", "timeout", "timeout");
  await sam.press(preview, "Post to #physics-p1");
  assert.match(wordsOn(preview), /Couldn't post that just now\.\*\* Nothing was posted\./);
  await sam.press(preview, "Post to #physics-p1");
  assert.equal(publicCards(world).length, 1);
});

test("a question withdrawn during the preview is never posted", async () => {
  const world = createWorld();
  const { service, sam } = world;
  const preview = await sam.command("challenge");
  service.withdrawn = true;
  await sam.press(preview, "Post to #physics-p1");
  assert.equal(wordsOn(preview), "**We've withdrawn this question to check it.**");
  assert.deepEqual(buttonsOn(preview), ["Swap question", "Cancel"]);
  assert.equal(publicCards(world).length, 0);
});

test("a card that couldn't be recorded is still posted, and can be closed", async () => {
  const world = createWorld();
  const { service, sam, logs, post } = world;
  service.faultFor = (_path, { action }) => (action === "attach" ? "serverError" : undefined);
  const card = await post();
  assert.equal(logs.at(-1)!.event, "attach_failed");
  await sam.press(sam.sees()[0]!, "Close card");
  assert.deepEqual(buttonsOn(card), ["See my result"]);
});

const closings: [string, (world: World, card: Message) => Promise<Message>][] = [
  ["the host's panel", ({ sam }) => sam.press(sam.sees()[0]!, "Close card")],
  ["the message menu", ({ sam }, card) => sam.messageCommand("Close card", card)],
];
for (const [from, close] of closings) {
  test(`closing from ${from} leaves results open`, async () => {
    const world = createWorld();
    const { maya, leo, sam, post } = world;
    const card = await post();
    await maya.press(card, "B");
    await close(world, card);
    assert.ok(
      sam
        .sees()
        .some((message) =>
          wordsOn(message).startsWith("**Closed.** Students who answered can still"),
        ),
    );
    assert.deepEqual(buttonsOn(card), ["See my result"]);
    assert.match(
      wordsOn(card),
      /-# Closed by the host · Your result is saved · BrillPrep Original$/,
    );

    const mine = await maya.press(card, "See my result");
    assert.match(wordsOn(mine), /Your first answer, B,[\s\S]*Working/);
    const none = await leo.press(card, "See my result");
    assert.match(wordsOn(none), /You didn't answer this one before it closed/);
    assert.deepEqual(buttonsOn(none), ["Start a fresh question"]);
  });
}

test("See my result can be tried again after a timeout", async () => {
  const { service, maya, sam, post } = createWorld();
  const card = await post();
  await maya.press(card, "B");
  await sam.press(sam.sees()[0]!, "Close card");
  service.faults.push("timeout", "timeout", "timeout");
  const failed = await maya.press(card, "See my result");
  assert.match(wordsOn(failed), /Couldn't open your result just now\.\*\* It's still saved\./);
  await maya.press(failed, "Try again");
  assert.match(wordsOn(failed), /Working/);
});

test("closing a withdrawn question takes the question away", async () => {
  const { service, sam, post } = createWorld();
  const card = await post();
  service.withdrawn = true;
  const panel = sam.sees()[0]!;
  await sam.press(panel, "Close card");
  assert.equal(wordsOn(card), "**We've withdrawn this question to check it.**");
  assert.deepEqual(buttonsOn(card), []);
  assert.match(wordsOn(panel), /its results are hidden too/);
});

test("a close that fails, or can't change the message, can be repeated", async () => {
  const { discord, service, sam, post } = createWorld();
  const card = await post();
  const panel = sam.sees()[0]!;
  service.faults.push("timeout", "timeout", "timeout");
  await sam.press(panel, "Close card");
  assert.match(wordsOn(panel), /Couldn't close that just now/);

  discord.fail = ({ path }) => (path.startsWith("/channels/") ? 403 : undefined);
  await sam.press(panel, "Close card");
  assert.match(wordsOn(panel), /Closed, but the message in #physics-p1 couldn't be updated/);

  discord.fail = () => undefined;
  await sam.press(panel, "Close card");
  assert.match(wordsOn(panel), /^\*\*Closed\.\*\* Students/);
  assert.deepEqual(buttonsOn(card), ["See my result"]);
});

test("closing after someone deleted the message is just closed", async () => {
  const { discord, sam, post } = createWorld();
  const card = await post();
  discord.messages.splice(discord.messages.indexOf(card), 1);
  const panel = sam.sees()[0]!;
  await sam.press(panel, "Close card");
  assert.match(wordsOn(panel), /^\*\*Closed\.\*\*/);
});

test("the message menu ignores messages that aren't our cards", async () => {
  const { service, sam, post } = createWorld();
  const card = await post();
  const calls = service.calls.length;
  const reply = await sam.messageCommand("Close card", { ...card, author: "123456789012345678" });
  assert.match(wordsOn(reply), /isn't a BrillPrep question/);
  assert.equal(service.calls.length, calls);
});

test("an embed card closes as an embed", async () => {
  const { sam, post } = createWorld({ messageFormat: "embed" });
  const card = await post();
  await sam.press(sam.sees()[0]!, "Close card");
  assert.deepEqual(buttonsOn(card), ["See my result"]);
  assert.match(wordsOn(card), /Closed by the host/);
});

test("commands stay in servers, and host ones start hidden from students", () => {
  const all = commandDefinitions();
  assert.deepEqual(
    all.map(({ name }) => name),
    ["physics", "me", "forget", "challenge", "Close card", "daily-limit"],
  );
  for (const command of all) {
    assert.deepEqual(command.contexts, [0]);
    assert.deepEqual(command.integration_types, [0]);
  }
  const manage = String(PermissionFlagsBits.ManageGuild);
  assert.deepEqual(
    all.map((command) => command.default_member_permissions),
    [undefined, undefined, undefined, manage, manage, manage],
  );
  assert.deepEqual(
    commandDefinitions({ hostedOnly: true }).map(({ name }) => name),
    ["me", "forget", "challenge", "Close card", "daily-limit"],
  );
});
