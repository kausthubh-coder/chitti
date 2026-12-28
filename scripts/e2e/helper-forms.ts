import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Command } from "@chitti/core/protocol";
import { type Chitti, createChitti } from "../../apps/server/src/app.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { prepareCodexHome } from "../../apps/server/src/harness/codex/codexHome.ts";
import { BROWSER_IDLE_MS } from "../../apps/server/src/screen/browsers.logic.ts";

const SECTIONS = 9;
const UNLOCK_MS = 35_000;
const FORMS = ["library", "garden", "kitchen", "studio"];
const root = resolve(import.meta.dir, "../../.chitti-dev");
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "helper-forms-"));
const claudeFolder = process.env.E2E_CLAUDE_FOLDER ?? null;
const botId = "lab";
const opened: Record<string, number> = {};
const saved: Record<string, { at: number; values: string[] }> = {};
const firstOpen: Record<string, number> = {};
const sum = (form: string, section: number, field: number) =>
  [form.length * 7 + section * 11 + field, section * 13 + field * 5 + 3] as const;
const expected = (form: string) =>
  Array.from({ length: SECTIONS * 2 }, (_, at) => {
    const [a, b] = sum(form, Math.floor(at / 2), at % 2);
    return `${form} ${a + b}`;
  });
const page = (form: string) => `<title>${form} form</title><h1>${form} form</h1>
<p>Section 1 is open. Each next section opens about ${UNLOCK_MS / 1000} seconds after you fill the one before it. The form keeps nothing until you press Save at the end, so don't reload it.</p>
${Array.from(
  { length: SECTIONS },
  (
    _,
    section,
  ) => `<fieldset id="s${section}" ${section ? "hidden" : ""}><legend>Section ${section + 1} of ${SECTIONS}</legend>
${[0, 1]
  .map((field) => {
    const [a, b] = sum(form, section, field);
    return `<label>Write the word "${form}", a space, then ${a} + ${b} <input name="s${section}f${field}"></label>`;
  })
  .join("<br>")}</fieldset>`,
).join("")}
<button id="save" hidden>Save</button><p id="done"></p>
<script>
const waiting = new Set();
document.addEventListener("input", () => {
  for (let n = 0; n < ${SECTIONS}; n++) {
    const section = document.getElementById("s" + n);
    if (section.hidden || waiting.has(n) || [...section.querySelectorAll("input")].some((i) => !i.value)) continue;
    waiting.add(n);
    setTimeout(() => (document.getElementById("s" + (n + 1)) ?? save).hidden = false, n + 1 < ${SECTIONS} ? ${UNLOCK_MS} : 0);
  }
});
save.onclick = async () => {
  await fetch("/save/${form}", { method: "POST", body: JSON.stringify([...document.querySelectorAll("input")].map((i) => i.value)) });
  done.textContent = "Saved. Reference ${form}-ok";
};
</script>`;
const site = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const [, first = "", form = ""] = new URL(request.url).pathname.split("/");
    if (first === "save") {
      saved[form] = { at: Date.now(), values: (await request.json()) as string[] };
      return new Response("ok");
    }
    if (!FORMS.includes(first)) return new Response("Not found", { status: 404 });
    opened[first] = (opened[first] ?? 0) + 1;
    firstOpen[first] ??= Date.now();
    return new Response(page(first), { headers: { "content-type": "text/html" } });
  },
});
let app: Chitti | undefined;
const mcp = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 255,
  fetch: (request) => app?.gateway.handle(request) ?? new Response(null, { status: 503 }),
});

function transcripts() {
  const folder = join(claudeFolder ?? join(homedir(), ".claude"), "projects", home.replace(/[^a-zA-Z0-9]/g, "-"));
  const parent = resolve(folder, "..");
  return readdirSync(parent)
    .filter((name) => name.startsWith(folder.slice(parent.length + 1)))
    .flatMap((name) => readdirSync(join(parent, name)).map((file) => join(parent, name, file)))
    .filter((file) => file.endsWith(".jsonl"))
    .map((file) => readFileSync(file, "utf8"));
}

try {
  const scope = prepareCodexHome(join(home, "codex"));
  app = createChitti({
    home,
    manager: "opus",
    browse: true,
    headlessChrome: true,
    toolsBaseUrl: mcp.url.origin,
    harnesses: { claude: new ClaudeHarness(() => {}, scope.cuaRepl, claudeFolder) },
    sharedSkills: join(home, "skills"),
    report: (line) => console.log(`[chitti] ${line}`),
  });
  const chitti = app;
  const dispatch = (command: Command) => assert(chitti.dispatch(crypto.randomUUID(), command).ok, command.type);
  dispatch({
    type: "bot.create",
    id: botId,
    job: "Fills practice forms on a local test site.",
    apps: [],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });
  const workers = new Map<string, { worker: string; from: number; to?: number }>();
  chitti.log.subscribe((event) => {
    if (event.type === "item.added" && event.item.kind === "card" && event.item.card.type === "approval") {
      const { botId, id: itemId } = event.item;
      setTimeout(() => dispatch({ type: "card.answer", botId, itemId, answer: { type: "approve" } }), 500);
    }
    if (event.type === "work.started")
      workers.set(event.workId, { worker: event.worker ?? "", from: event.at, to: undefined });
    if (event.type === "work.ended") {
      const work = workers.get(event.workId)!;
      work.to = event.at;
      console.log(`${work.worker} ${event.status} after ${Math.round((event.at - work.from) / 1000)} s`);
    }
  });
  const [mine, ...theirs] = FORMS.map((form) => `${site.url}${form}`);
  dispatch({
    type: "chat.send",
    botId,
    text: `Fill four practice forms on my local test site at the same time and press Save on each; this message is my OK for those four Saves. Start three helpers, one for each of ${theirs.join(", ")}. While they work, fill ${mine} yourself. Each form opens section by section, so keep each one open in its own tab until its page says Saved. Then tell me the four references.`,
  });
  const deadline = Date.now() + 14 * 60_000;
  const busy = () => {
    const bot = chitti.log.state().bots[botId]!;
    return bot.turn || bot.works?.length || bot.queue?.length || bot.reports?.length || chitti.runner.isRunning(botId);
  };
  while (busy() && Date.now() < deadline) await Bun.sleep(1000);
  const chrome = await chitti.browsers.chromeFor(botId);
  const left = (await chrome.pages()).map(({ url }) => URL.parse(url)?.pathname ?? url);
  await chitti.browsers.sweep(Date.now() + BROWSER_IDLE_MS + 1000);
  const reopened = await chitti.browsers.chromeFor(botId);
  const leftLater = (await reopened.pages()).map(({ url }) => URL.parse(url)?.pathname ?? url);
  const overlap = Math.min(...FORMS.map((form) => saved[form]?.at ?? 0)) - Math.max(...Object.values(firstOpen));
  const text = transcripts();
  const count = (words: RegExp) => text.reduce((total, one) => total + (one.match(words)?.length ?? 0), 0);
  const result = {
    helpers: [...new Set([...workers.values()].map(({ worker }) => worker))],
    overlapSeconds: Math.round(overlap / 1000),
    opened,
    kept: FORMS.map((form) => JSON.stringify(saved[form]?.values) === JSON.stringify(expected(form))),
    transcripts: text.length,
    browserCalls: count(/"name":"mcp__chitti_chrome__browser_\w+"/g),
    lostTabs: count(/You have no tab open yet|That tab is closed/g),
    tabsLeft: left,
    tabsAfterChromeCloses: leftLater,
    cards: chitti.log
      .state()
      .bots[botId]!.items.flatMap((item) =>
        item.kind === "card" && item.card.type !== "watch" ? [item.card.type] : [],
      ),
    reply: chitti.log
      .state()
      .bots[botId]!.items.flatMap((item) => (item.kind === "bot" ? [item.text] : []))
      .at(-1),
  };
  console.log(JSON.stringify(result, null, 1));
  assert(!busy(), "Still working after 14 minutes.");
  assert.equal(result.helpers.length, 3);
  assert(overlap >= 5 * 60_000, "The four forms were open together for less than five minutes.");
  assert.deepEqual(result.kept, [true, true, true, true]);
  assert.deepEqual(Object.values(opened), [1, 1, 1, 1], "A form was opened again.");
  assert(result.browserCalls > 0 && result.transcripts >= 4, "The transcripts are missing.");
  assert.equal(result.lostTabs, 0);
  assert.deepEqual(
    leftLater.filter((path) => FORMS.includes(path.slice(1))),
    [],
    "A form's tab came back after Chrome closed.",
  );
  console.log("ok one manager and three helpers filled four forms at the same time and lost nothing");
} finally {
  await app?.close();
  site.stop(true);
  mcp.stop(true);
  rmSync(home, { recursive: true, force: true });
}
process.exit(0);
