/**
 * Writes preview/index.html: the real bot's messages, drawn roughly the way
 * Discord draws them. It connects to nothing and uses synthetic questions.
 * Sizes are a guess. Only Discord itself can show how buttons wrap on a phone.
 *
 *   npm run preview
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ButtonStyle,
  ComponentType,
  type APIComponentInContainer,
  type APIEmbed,
  type APIMessageTopLevelComponent,
} from "discord.js";
import { wordsOn, type Message } from "../test/support/fake-discord";
import { CABLE_CAR, GRAPH_RESULT, lesson, progress, RETRY } from "../test/support/fake-service";
import { createWorld } from "../test/support/world";

const NOW = Date.parse("2030-01-16T16:00:00Z");
type Scene = { id: string; title: string; messages: Message[] };
const scenes: Scene[] = [];
const scene = (id: string, title: string, ...messages: Message[]) =>
  scenes.push({ id, title, messages: structuredClone(messages) });

async function play(): Promise<void> {
  const first = createWorld();
  const preview = await first.sam.command("challenge");
  scene("host-preview", "Host: preview", preview);
  await first.sam.press(preview, "Post to #physics-p1");
  const shared = first.discord.messages.find(({ onlyFor }) => onlyFor === null)!;
  scene("shared", "Everyone: the shared card", shared);
  scene("host-panel", "Host: after posting", preview);
  const wrong = await first.maya.press(shared, "B");
  scene("wrong", "Maya: a wrong answer", shared, wrong);
  scene("right", "Leo: a correct answer", shared, await first.leo.press(shared, "C"));
  await first.maya.press(wrong, "Report");
  scene("report", "Maya: report menu", wrong);
  await first.sam.press(preview, "Close card");
  scene(
    "closed",
    "Maya: closed by the host",
    shared,
    await first.maya.press(shared, "See my result"),
  );

  const card = await first.maya.command("physics");
  scene("physics", "Everyone: Maya's /physics", card);
  scene("not-yours", "Leo: pressing Maya's question", card, await first.leo.press(card, "A"));
  first.service.hold();
  first.maya.tap(card, "C");
  await new Promise((done) => setTimeout(done, 20));
  scene("checking", "Everyone: being checked", card);
  first.service.release();
  await first.discord.idle();
  scene("physics-result", "Everyone: the card becomes its result", card);

  const second = createWorld();
  const retry = await second.maya.command("physics");
  second.service.faults.push("timeout", "timeout", "timeout");
  scene("failed", "Maya: a timeout", await second.maya.press(retry, "C"));
  const open = await second.post();
  second.service.faults.push("itemWithdrawn", "dailyLimit");
  scene(
    "notices",
    "Maya: withdrawn, then the limit",
    await second.maya.press(open, "A"),
    await second.maya.press(open, "A"),
  );

  await playLesson();
  await playLimit("layout");
  await playLimit("embed");

  const settings = createWorld();
  scene(
    "daily-limit",
    "Admin: /daily-limit",
    await settings.sam.command("daily-limit", { values: { questions: 5 } }),
  );

  const embeds = createWorld({ messageFormat: "embed" });
  const plain = await embeds.maya.command("physics");
  scene("embed", "Fallback: /physics as an embed", plain);
  scene("embed-result", "Fallback: its result", await embeds.maya.press(plain, "C"));
}

/** From a missed question to the check, with every way of stopping. */
async function playLesson(): Promise<void> {
  const { service, maya, post } = createWorld();
  const { result } = lesson.missedChallenge.data;
  const check = { ...CABLE_CAR, ref: lesson.solvedCheck.data.result.cardRef };
  const web = {
    label: "Try a graph on BrillPrep",
    url: "https://example.test/sample/motion-graph",
  };
  service.matched.check = { card: check, stock: "available" };
  service.results.set(result.cardRef, result);
  service.results.set(check.ref, lesson.solvedCheck.data.result);
  service.results.set(RETRY.ref, {
    ...lesson.solvedRetry.data.result,
    actions: ["practice", "web", "working", "report", "finish"],
    continuation: web,
  });
  const shared = await post();
  const missed = await maya.press(shared, "B");
  scene("missed", "Maya: a miss, with one way forward", shared, missed);
  const again = await maya.press(missed, "Try another like this");
  scene("again", "Maya: another like it", missed, again);
  await maya.press(again, "D");
  scene("again-result", "Maya: got it this time, with the web link on", again);

  const correct = lesson.correctChallenge.data.result;
  service.results.set(result.cardRef, correct);
  const guess = await maya.press(shared, "C");
  scene("correct", "Maya: right, but was it a guess?", guess);
  const thanks = await maya.press(guess, "I guessed");
  scene("guessed", "Maya: after I guessed", guess, thanks);

  service.results.set(result.cardRef, result);
  const from = { topic: "motion", from: "2030-01-19T00:00:00.000Z" };
  service.matched.retry = { card: null, stock: "empty", bookedCheck: from };
  const none = await maya.press(shared, "B");
  await maya.press(none, "Try another like this");
  scene("no-match", "Maya: no other question on the idea", none);
  await maya.press(none, "Finish");
  scene("finish", "Maya: after Finish, a check booked", none);

  service.me = lesson.meWithDueCheck.data;
  const offer = await maya.command("physics");
  scene("offer", "Maya: back three days or a month later", offer);
  const panel = await maya.command("me");
  scene("me-check", "Maya: /me with a check ready", panel);
  await maya.press(offer, "Try the motion check");
  await maya.press(offer, "B");
  scene("check-result", "Maya: the check, answered", offer);

  service.me = progress.meWithHistory.data;
  scene("me", "Maya: /me", await maya.command("me"));
  service.me = progress.meNewStudent.data;
  scene("me-new", "Maya: /me before any answer", await maya.command("me"));
  const ask = await maya.command("forget");
  scene("forget", "Maya: /forget", ask);
  await maya.press(ask, "Delete my records");
  scene("forgotten", "Maya: deleted", ask);
}

/** The day's last question, and every way of asking for one more. */
async function playLimit(messageFormat: "layout" | "embed"): Promise<void> {
  const { service, maya } = createWorld({ messageFormat });
  const add = (id: string, title: string, ...messages: Message[]) =>
    scene(`limit-${id}-${messageFormat}`, `At the limit (${messageFormat}): ${title}`, ...messages);
  const { data } = progress.meWithHistory;
  const allowance = progress.allowanceAfterTheLastOne;
  const { allowance: before, actions } = progress.answerThatUsedOne.data.result;
  const answer = (over: object) => {
    const result = { ...GRAPH_RESULT, allowance: before, actions, ...over };
    service.faults.push({ status: 200, body: { data: { result } } });
  };

  const last = await maya.command("physics");
  answer({ allowance, actions: ["working", "report", "finish"] });
  add("last", "the last answer", await maya.press(last, "C"));

  const card = await maya.command("physics");
  answer({});
  await maya.press(card, "C");
  service.faults.push("dailyLimit");
  add("next", "Next question", card, await maya.press(card, "Next question"));

  service.faultFor = (path) => (path === "/cards" ? "dailyLimit" : undefined);
  add("physics", "/physics", await maya.command("physics"));
  service.me = { ...data, openCard: null, allowance };
  add("me", "/me", await maya.command("me"));
  service.me = { ...lesson.meWithDueCheck.data, allowance };
  add("check", "/physics with a check ready", await maya.command("physics"));
}

/* -------------------------------- drawing -------------------------------- */

const escape = (text: string) =>
  text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function time(seconds: number, style: string): string {
  if (style === "R") return `${Math.round((NOW / 1000 - seconds) / 86_400)} days ago`;
  if (style === "D") {
    const options = { dateStyle: "long", timeZone: "UTC" } as const;
    return new Date(seconds * 1000).toLocaleDateString("en-GB", options);
  }
  return new Date(seconds * 1000).toISOString().slice(11, 16);
}

function markdown(text: string): string {
  const kept: string[] = [];
  const keep = (value: string) => `\u0001${kept.push(escape(value)) - 1}\u0002`;
  return (
    text
      .replace(/<t:(\d+):(\w)>/g, (_, seconds: string, style: string) =>
        keep(time(+seconds, style)),
      )
      .replace(/\\([^0-9A-Za-z\s])/g, (_, character: string) => keep(character))
      .split("\n")
      .map((line) => {
        const small = line.startsWith("-# ");
        const html = escape(small ? line.slice(3) : line).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
        return `<div${small ? ' class="small"' : ""}>${html || "&nbsp;"}</div>`;
      })
      .join("")
      // eslint-disable-next-line no-control-regex
      .replace(/\u0001(\d+)\u0002/g, (_, index: string) => kept[+index]!)
  );
}

/** A `diff` code block, in the colours Discord's own highlighting uses. */
const diff = (code: string) =>
  `<pre>${code
    .split("\n")
    .map((line) => {
      const look = { "+": "added", "-": "removed" }[line[0] ?? ""] ?? "";
      return `<span class="${look}">${escape(line)}</span>`;
    })
    .join("\n")}</pre>`;

/** Text with any code block in it. Nothing inside one is read as markdown. */
const drawText = (text: string) =>
  text
    .split(/```diff\n([\s\S]*?)\n```\n?/)
    .map((part, index) => (index % 2 ? diff(part) : part && markdown(part)))
    .join("");

/** The fixture's picture has a made-up address, so draw the graph it describes. */
function graph(alt: string): string {
  const x = (t: number) => 60 + t * 52;
  const y = (v: number) => 250 - v * 18;
  const grid = [0, 1, 2, 3, 4, 5, 6]
    .map(
      (t) =>
        `<path d="M${x(t)} 34V250" stroke="#d5d8dd"/><text x="${x(t)}" y="268" text-anchor="middle">${t}</text>`,
    )
    .concat(
      [0, 2, 4, 6, 8, 10, 12].map(
        (v) =>
          `<path d="M60 ${y(v)}H372" stroke="#d5d8dd"/><text x="52" y="${y(v) + 4}" text-anchor="end">${v}</text>`,
      ),
    );
  return `<figure><svg viewBox="0 0 400 300" role="img" aria-label="${escape(alt)}"><path fill="#fff" d="M0 0h400v300H0z"/>${grid.join("")}<path d="M60 ${y(4)}L372 ${y(10)}" stroke="#111" stroke-width="2.5"/><text x="216" y="290" text-anchor="middle">time / s</text><text transform="rotate(-90 18 140)" x="18" y="140" text-anchor="middle">velocity / m s⁻¹</text></svg>${alt ? "<i>ALT</i>" : ""}</figure>`;
}

type Component = APIMessageTopLevelComponent | APIComponentInContainer;

function draw(component: Component): string {
  switch (component.type) {
    case ComponentType.TextDisplay:
      return `<div class="text">${drawText(component.content)}</div>`;
    case ComponentType.MediaGallery:
      return component.items.map((item) => graph(item.description ?? "")).join("");
    case ComponentType.Separator:
      return "<hr>";
    case ComponentType.Container: {
      const edge =
        component.accent_color == null
          ? ""
          : ` style="border-left:4px solid #${component.accent_color.toString(16).padStart(6, "0")}"`;
      return `<div class="box"${edge}>${component.components.map(draw).join("")}</div>`;
    }
    case ComponentType.ActionRow:
      return `<div class="row">${component.components
        .map((item) => {
          if (item.type === ComponentType.StringSelect) {
            const options = item.options.map(({ label }) => `<div>${escape(label)}</div>`).join("");
            return `<div class="menu"><div class="hint">${escape(item.placeholder ?? "")} ⌄</div>${options}</div>`;
          }
          if (item.type !== ComponentType.Button || !("label" in item)) return "";
          const look = { [ButtonStyle.Primary]: "primary", [ButtonStyle.Danger]: "danger" };
          const style = look[item.style as keyof typeof look] ?? "";
          const label = `${escape(item.label ?? "")}${item.style === ButtonStyle.Link ? " ↗" : ""}`;
          return `<button class="${style}"${item.disabled ? " disabled" : ""}>${label}</button>`;
        })
        .join("")}</div>`;
    default:
      return "";
  }
}

const drawEmbed = ({ author, description, image, footer, color }: APIEmbed) =>
  `<div class="box" style="border-left:4px solid #${(color ?? 0x4e5058).toString(16)}">${[
    author && `<div class="small">${escape(author.name)}</div>`,
    description && `<div class="text">${drawText(description)}</div>`,
    image && graph(""),
    footer && `<div class="small">${escape(footer.text)}</div>`,
  ]
    .filter(Boolean)
    .join("")}</div>`;

function drawMessage(message: Message, all: Message[]): string {
  const source = all.find(({ id }) => id === message.replyTo);
  const line =
    source &&
    wordsOn(source)
      .split("\n")
      .find((text) => !/^(-#|\*\*|```|[+-] )/.test(text));
  const above = message.command
    ? `used ${message.command}`
    : line && `<b>BrillPrep</b> ${escape(line)}`;
  return `<article${message.onlyFor ? ' class="private"' : ""}>${above ? `<div class="above">${above}</div>` : ""}<div class="avatar">B</div><div class="body"><b>BrillPrep</b> <span class="app">APP</span>${
    message.content ? `<div class="text">${markdown(message.content)}</div>` : ""
  }${message.embeds.map(drawEmbed).join("")}${message.components.map(draw).join("")}${
    message.onlyFor ? '<div class="small">Only you can see this · <u>Dismiss message</u></div>' : ""
  }</div></article>`;
}

const STYLE = `
:root{--bg:#313338;--box:#2b2d31;--text:#dbdee1;--muted:#a3a8b1;--line:#3f4147;--button:#4e5058;--button-text:#fff;--private:rgba(88,101,242,.08);--added:#7ce38b;--removed:#ff8080}
.light{--bg:#fff;--box:#f2f3f5;--text:#313338;--muted:#5c5e66;--line:#dcdee1;--button:#e3e5e8;--button-text:#2e3338;--added:#1a7f37;--removed:#cf222e}
body{margin:0;background:#111;font:16px/1.375 "gg sans","Noto Sans",system-ui,sans-serif}
main{display:flex;flex-wrap:wrap;gap:24px;padding:16px;align-items:flex-start}
section{background:var(--bg);color:var(--text);padding:8px 0}
.w320{width:320px}.w390{width:390px}.w720{width:720px}
h2{font-size:12px;margin:0;padding:0 16px 8px;color:var(--muted)}
article{display:grid;grid-template-columns:40px 1fr;gap:0 12px;padding:8px 12px}
.private{background:var(--private)}
.above{grid-column:2;font-size:13px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.avatar{grid-column:1;width:40px;height:40px;border-radius:50%;background:#2f6f6a;color:#fff;display:grid;place-items:center}
.body{min-width:0}.app{background:#5865f2;color:#fff;font-size:10px;padding:1px 4px;border-radius:4px}
.box{background:var(--box);border:1px solid var(--line);border-radius:8px;padding:14px;margin:4px 0;display:grid;gap:8px;max-width:560px;overflow-wrap:anywhere}
.small{font-size:13px;color:var(--muted)}
pre{margin:0 0 6px;padding:7px;border:1px solid var(--line);border-radius:4px;background:var(--bg);font:14px/18px Menlo,Consolas,monospace;white-space:pre-wrap}
.added{color:var(--added)}.removed{color:var(--removed)}
hr{width:100%;border:0;border-top:1px solid var(--line);margin:4px 0}
.row{display:flex;flex-wrap:wrap;gap:8px;margin-top:2px}
button{font:500 14px/18px inherit;font-family:inherit;min-width:60px;padding:8px 16px;border:0;border-radius:8px;background:var(--button);color:var(--button-text)}
button.primary{background:#5865f2;color:#fff}button.danger{background:#d22d39;color:#fff}button:disabled{opacity:.5}
.w320 article{grid-template-columns:36px 1fr;gap:0 10px;padding:4px 10px}.w320 .avatar{width:36px;height:36px}.w320 button{min-width:48px;padding:8px 12px}
.menu{border:1px solid var(--line);border-radius:8px;width:100%}.menu div{padding:8px 12px}.menu .hint{color:var(--muted);border-bottom:1px solid var(--line)}
figure{margin:0;position:relative}svg{width:100%;border-radius:8px;display:block;font:12px Arial}figure i{position:absolute;left:8px;bottom:8px;background:#000b;color:#fff;font:700 11px sans-serif;padding:3px 6px;border-radius:4px}`;

/** Every scene at one width and theme. `?only=id,id` picks some of them. */
const page =
  () => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Bot preview</title><style>${STYLE}</style>
<main>${scenes
    .map(
      ({ id, title, messages }) =>
        `<section data-id="${id}"><h2>${escape(title)}</h2>${messages.map((message) => drawMessage(message, messages)).join("")}</section>`,
    )
    .join("\n")}</main>
<script>
const q = new URLSearchParams(location.search);
const only = q.get("only")?.split(",");
for (const s of document.querySelectorAll("section")) {
  s.className = "w" + (q.get("width") ?? 390) + (q.get("theme") === "light" ? " light" : "");
  s.hidden = only ? !only.includes(s.dataset.id) : false;
}
</script>`;

async function main(): Promise<void> {
  Date.now = () => NOW;
  await play();
  mkdirSync("preview", { recursive: true });
  const file = resolve("preview/index.html");
  writeFileSync(file, page());
  console.log(`${scenes.length} scenes: ${file}?width=390&theme=dark (width 320, 390 or 720)`);
}

void main();
