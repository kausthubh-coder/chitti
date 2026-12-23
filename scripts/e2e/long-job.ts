import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { addUpLists, countLine, jobView, liveList, nowLine } from "@chitti/core/jobList.logic";
import type { AppState, Command } from "@chitti/core/protocol";
import { openEventLog } from "../../apps/server/src/events/eventLog.ts";
import { chittiChrome } from "../../apps/server/src/logins/chittiChrome.ts";
import { browserProfile } from "../../apps/server/src/screen/browsers.logic.ts";

assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const slow = process.argv.includes("slow");
const by = slow ? "slow" : process.argv.includes("alone") ? "alone" : "helpers";
const root = resolve(import.meta.dir, "../..");
const botId = "stockroom";
const HALVES = [
  ["Beaker", "Funnel", "Pipette", "Flask", "Burette"],
  ["Tongs", "Gloves", "Goggles", "Scale", "Spatula"],
];
const ITEMS = HALVES.flat();
const SLOW_MS = slow ? 20_000 : 4000;
const out = join(root, ".agents", "reports", "job-progress", `real-${by}`);
mkdirSync(out, { recursive: true });
mkdirSync(join(root, ".chitti-dev"), { recursive: true });
const home = mkdtempSync(join(root, ".chitti-dev", "job-progress-"));
const profileDir = browserProfile(home, botId);
const startedAt = Date.now();
const lines: string[] = [];
const say = (line: string) => {
  lines.push(`${((Date.now() - startedAt) / 1000).toFixed(1).padStart(6)}s  ${line}`);
  console.log(lines.at(-1));
};

let pressed = 0;
const added: { item: string; shelf: string; at: number }[] = [];
const site = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    const shelf = searchParams.get("shelf") ?? "";
    if (pathname === "/add") {
      const item = await request.text();
      pressed++;
      await Bun.sleep(SLOW_MS);
      added.push({ item, shelf, at: Date.now() });
      say(`site: "${item}" is on shelf ${shelf} (${added.length} in all)`);
      return new Response(null, { status: 204 });
    }
    if (pathname !== "/shelf") return new Response(null, { status: 404 });
    const mine = added.filter((one) => one.shelf === shelf);
    return new Response(
      `<!doctype html><meta charset=utf-8><title>Shelf ${shelf}</title><h1>Shelf ${shelf}</h1>
      <label>Item <input id="item"></label><button id="add">Add item</button><p id="said"></p>
      <ul id="list">${mine.map(({ item }) => `<li>${item}</li>`).join("")}</ul>
      <script>
        add.onclick = async () => { const v = item.value; said.textContent = "Saving " + v;
          await fetch("/add?shelf=${shelf}", { method: "POST", body: v });
          list.append(Object.assign(document.createElement("li"), { textContent: v })); item.value = "";
          said.textContent = v + " is saved"; };
      </script>`,
      { headers: { "content-type": "text/html" } },
    );
  },
});
const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
const port = probe.port;
await probe.stop(true);
const base = `http://127.0.0.1:${port}`;
const seed = openEventLog(join(home, "events.sqlite"));
seed.append({
  type: "subscriptions.changed",
  subscriptions: [
    {
      id: "claude",
      harness: "claude",
      name: "Claude",
      folder: process.env.E2E_CLAUDE_FOLDER?.replace(/^~/, homedir()) ?? null,
    },
    { id: "codex", harness: "codex", name: "Codex", folder: null },
  ],
});
seed.close();

let server: Bun.Subprocess | null = null;
async function until(what: string, done: () => Promise<unknown> | unknown, seconds: number) {
  const end = Date.now() + seconds * 1000;
  while (!(await done())) {
    assert(Date.now() < end, `Timed out waiting for ${what}.`);
    await Bun.sleep(100);
  }
}
async function start(version: string) {
  server = Bun.spawn(["bun", "apps/server/src/main.ts"], {
    cwd: root,
    stdout: Bun.file(join(out, `server-${version}.log`)),
    stderr: Bun.file(join(out, `server-${version}.err`)),
    env: {
      ...process.env,
      PORT: String(port),
      HOST: "127.0.0.1",
      CHITTI_HOME: home,
      CHITTI_VERSION: version,
      CHITTI_TRUST_LOCAL: "1",
      CHITTI_SHARED_SKILLS: "none",
      CHITTI_T3: "none",
    },
  });
  const up = () =>
    fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) }).then(
      () => true,
      () => false,
    );
  await until("the server to answer", up, 60);
  say(`server ${version} is up`);
}
async function stop() {
  if (!server) return;
  server.kill("SIGTERM");
  const late = setTimeout(() => server?.kill("SIGKILL"), 20_000);
  await server.exited;
  clearTimeout(late);
  server = null;
  say("server stopped");
}
const state = async () => (await (await fetch(`${base}/api/state`)).json()) as AppState;
const bot = async () => (await state()).bots[botId]!;
async function send(command: Command) {
  const response = await fetch(`${base}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ commandId: crypto.randomUUID(), command }),
  });
  const receipt = (await response.json()) as { ok: boolean; error?: string };
  assert(receipt.ok, `${command.type}: ${receipt.error}`);
}
async function closeBotChrome() {
  const chrome = chittiChrome({ profileDir });
  if (await chrome.attach()) await chrome.quit();
}

const failures: string[] = [];
const check = (what: string, ok: boolean) => {
  say(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};
const see = async () => {
  const now = await state();
  const seen = now.bots[botId];
  const list = seen && (liveList(seen) ?? addUpLists(seen.lists ?? []).at(-1));
  if (!list) return null;
  const view = jobView(list, now.cards);
  const line = `${countLine(list, now.cards)}. ${nowLine(list, now.cards, Date.now())}`.trim();
  return {
    line,
    done: view.done.map(({ name }) => name),
    items: list.items.map(({ name }) => name),
    ended: list.endedAt,
  };
};
const onSite = (name: string) => added.find(({ item }) => name.endsWith(item));
const wrong: string[] = [];
const totals = new Set<number>();
let watching = true;
let last = "";
async function watch() {
  while (watching) {
    const seen = await see().catch(() => null);
    if (seen && seen.line !== last) {
      last = seen.line;
      totals.add(seen.items.length);
      say(`shown: ${seen.line}`);
      const early = seen.done.filter((name) => !onSite(name));
      if (early.length) wrong.push(`${early.join(", ")} counted before the site had it`);
    }
    await Bun.sleep(150);
  }
}
async function ask(text: string, seconds: number) {
  const before = new Set((await bot()).items.map(({ id }) => id));
  const running = (await bot()).works?.map(({ id }) => id) ?? [];
  const asked = Date.now();
  say(`he asks: ${text}`);
  await send({ type: "chat.send", botId, text });
  let reply = "";
  await until(
    "the answer",
    async () => {
      const said = (await bot()).items.find((item) => item.kind === "bot" && !before.has(item.id));
      if (said?.kind !== "bot") return false;
      if (/\d|one|two|three|four|five/i.test(said.text)) reply = said.text;
      else {
        before.add(said.id);
        say(`not an answer: ${said.text}`);
      }
      return reply;
    },
    seconds,
  );
  const took = (Date.now() - asked) / 1000;
  const truth = (await see())!;
  say(`answer after ${took.toFixed(1)} s: ${reply}`);
  say(`shown then: ${truth.line}`);
  const now = (await bot()).works?.map(({ id }) => id) ?? [];
  return { took, reply, truth, kept: running.every((id) => now.includes(id)) };
}
const saysCount = (reply: string, done: number) =>
  [done - 1, done].some((n) => new RegExp(`\\b${n}\\b`).test(reply) || reply.toLowerCase().includes(WORDS[n]!));
const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

const watcher = watch();
try {
  await start("before");
  await send({
    type: "bot.create",
    id: botId,
    job: "Look after the shelves on the local stockroom site.",
    apps: [],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });
  await send({ type: "bot.update", botId, patch: { models: { helpers: "opus", effort: "low" } } });
  const shelf = (name: string) => `${site.url}shelf?shelf=${name}`;
  const rules =
    "The Add item button takes a few seconds, and the page says when an item is saved. Add one item per browser call and never add one twice. It's our own test page, so you don't need to ask me before you add.";
  const job =
    by === "helpers"
      ? `In Chrome, put ${HALVES[0]!.join(", ")} on ${shelf("A")} and ${HALVES[1]!.join(", ")} on ${shelf("B")}. ${rules} Give each shelf to its own helper, two helpers at once, and don't use Chrome yourself.`
      : `In your own Chrome, put ${ITEMS.join(", ")} on ${shelf("A")}. ${rules} Do it yourself, without a helper.`;
  await send({ type: "chat.send", botId, text: job });
  await until("a few items", () => (slow ? added.length >= 1 : added.length >= 3), 240);
  const first = await see();
  check(`all ten are on the list: ${first?.items.join(", ")}`, first?.items.length === ITEMS.length);
  if (by === "helpers") check("two helpers work", (await bot()).works?.length === 2);
  if (by !== "helpers") {
    const saving = pressed;
    await until("the next press", () => pressed > saving, 60);
    say("the bot is in the middle of a browser call");
  }
  const answer = await ask("How long?", 90);
  check(`the answer gives the count (${answer.took.toFixed(1)} s)`, saysCount(answer.reply, answer.truth.done.length));
  check("the work went on", answer.kept);
  if (by === "helpers") {
    await until("five items", () => added.length >= 5, 240);
    const before = await see();
    await stop();
    await start("after");
    const after = await see();
    check(
      `right after the restart: "${after?.line}", before it: "${before?.line}"`,
      after!.done.length >= before!.done.length && after!.done.every(onSite),
    );
  }
  if (slow) await send({ type: "turn.stop", botId });
  await until("the bot to finish", async () => !(await bot()).turn, 420);
  const end = (await see())!;
  if (!slow)
    check(
      `every item was added once (${added.length})`,
      added
        .map(({ item }) => item)
        .sort()
        .join() === [...ITEMS].sort().join(),
    );
  check(`the finished list: ${end.line}`, (slow || end.done.length === ITEMS.length) && end.ended !== undefined);
  check(`the total was right from the start: ${[...totals].join(", then ")}`, [...totals].join() === "10");
  check(`the count was never ahead of the site ${wrong.join("; ")}`, wrong.length === 0);
  const log = openEventLog(join(home, "events.sqlite"));
  const marks = log
    .ofTypes(["list.marked"], 0)
    .flatMap((event) =>
      event.type === "list.marked"
        ? event.marks.filter(({ state }) => state === "done").map(({ name }) => ({ name, at: event.at }))
        : [],
    );
  log.close();
  const behind = marks.map(({ name, at }) => (at - onSite(name)!.at) / 1000);
  say(`seconds from the site's save to the count: ${behind.map((s) => s.toFixed(1)).join(", ")}`);
  const { items } = await bot();
  say(`chat: ${items.flatMap((item) => (item.kind === "bot" ? [item.text] : [])).join(" | ")}`);
} catch (error) {
  failures.push(String(error));
  say(`FAIL ${error}`);
} finally {
  watching = false;
  await watcher;
  await stop();
  await closeBotChrome();
  site.stop(true);
  writeFileSync(join(out, "run.txt"), `${lines.join("\n")}\n`);
  console.log(`home ${home}\nreport ${join(out, "run.txt")}`);
}
process.exit(failures.length ? 1 : 0);
