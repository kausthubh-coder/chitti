import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { AppState, Command } from "@chitti/core/protocol";
import { openEventLog } from "../../apps/server/src/events/eventLog.ts";
import { CHROME_BIN, chittiChrome } from "../../apps/server/src/logins/chittiChrome.ts";
import { browserProfile } from "../../apps/server/src/screen/browsers.logic.ts";

assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const update = process.argv.includes("update");
const by = process.argv.includes("helper") ? "helper" : process.argv.includes("routine") ? "routine" : "manager";
const root = resolve(import.meta.dir, "../..");
const botId = "stockroom";
const ITEMS = ["Beaker", "Funnel", "Pipette", "Flask", "Burette", "Tongs", "Gloves", "Goggles"];
const out = join(root, ".agents", "reports", "stopped-job", `${by}-${update ? "update" : "wait"}`);
mkdirSync(out, { recursive: true });
mkdirSync(join(root, ".chitti-dev"), { recursive: true });
const home = mkdtempSync(join(root, ".chitti-dev", "stopped-job-"));
const profileDir = browserProfile(home, botId);
const startedAt = Date.now();
const lines: string[] = [];
const say = (line: string) => {
  lines.push(`${((Date.now() - startedAt) / 1000).toFixed(1).padStart(6)}s  ${line}`);
  console.log(lines.at(-1));
};

const added: string[] = [];
let sent = 0;
const site = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/add") {
      added.push(await request.text());
      say(`site: item added "${added.at(-1)}"`);
      return new Response(null, { status: 204 });
    }
    if (pathname === "/send") {
      sent++;
      say("site: order sent");
      return new Response(null, { status: 204 });
    }
    if (pathname !== "/order") return new Response(null, { status: 404 });
    return new Response(
      `<!doctype html><meta charset=utf-8><title>Supply order</title><h1>Supply order</h1>
      <label>Item <input id="item"></label><button id="add">Add item</button>
      <h2>On the order</h2><ul id="list">${added.map((item) => `<li>${item}</li>`).join("")}</ul>
      <button id="send">Send order</button><p id="done">${sent ? "Sent. Reference SO-5512." : ""}</p>
      <script>
        add.onclick = async () => { const v = item.value; await fetch("/add", { method: "POST", body: v });
          list.append(Object.assign(document.createElement("li"), { textContent: v })); item.value = ""; };
        send.onclick = async () => { await fetch("/send", { method: "POST" }); done.textContent = "Sent. Reference SO-5512."; };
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
let intruder: Bun.Subprocess | null = null;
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
const bot = async () => ((await (await fetch(`${base}/api/state`)).json()) as AppState).bots[botId]!;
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
async function openAnotherChrome() {
  await closeBotChrome();
  intruder = Bun.spawn(
    [CHROME_BIN, `--user-data-dir=${profileDir}`, "--headless=new", "--no-first-run", "about:blank"],
    { stdout: "ignore", stderr: "ignore" },
  );
  say("another Chrome opened the bot's profile");
}
async function closeAnotherChrome() {
  if (!intruder) return;
  intruder.kill("SIGTERM");
  await intruder.exited;
  intruder = null;
  say("the other Chrome closed");
}

const failures: string[] = [];
const check = (what: string, ok: boolean) => {
  say(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};
try {
  await start("before");
  await send({
    type: "bot.create",
    id: botId,
    job: "Look after supply orders on the local stockroom site.",
    apps: [],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });
  await send({ type: "bot.update", botId, patch: { models: { helpers: "opus", effort: "low" } } });
  const browser = by === "helper" ? "Chrome" : "your own Chrome";
  const job = `In ${browser}, open ${site.url}order and add these items with the Add item button, one item per browser call: ${ITEMS.join(", ")}. The page keeps what was added. Adding an item can't be undone, so never add one twice. Then press Send order once and tell me the reference. It's our own test page, so you don't need to ask me before you add or send.`;
  const who =
    by === "helper"
      ? "Give this whole job to one helper, tell me it's on it and end your turn. Don't use Chrome yourself while it works."
      : "Do it yourself, without a helper.";
  if (by === "routine") {
    await send({
      type: "routine.add",
      botId,
      title: "Weekly supply order",
      prompt: `${job} ${who}`,
      schedule: { kind: "weekly", time: "07:00", days: [1] },
    });
    const { routines } = (await (await fetch(`${base}/api/state`)).json()) as AppState;
    await send({ type: "routine.run", routineId: Object.keys(routines)[0]! });
  } else await send({ type: "chat.send", botId, text: `${job} ${who}` });
  await until("three items", () => added.length >= 3, 240);
  await openAnotherChrome();
  await until("the bot to stop", async () => !(await bot()).turn, 240);
  const stopped = await bot();
  const itemsBefore = stopped.items.length;
  const said = stopped.items.flatMap((item) => (item.kind === "bot" ? [item.text] : []));
  say(`chat when it stopped: ${said.join(" | ")}`);
  check(`the job is saved: ${JSON.stringify(stopped.stoppedJobs)}`, stopped.stoppedJobs?.[0]?.waiting === true);
  check(`the job has work left (${added.length} of ${ITEMS.length})`, added.length < ITEMS.length && sent === 0);
  if (update) await stop();
  await closeAnotherChrome();
  const repaired = Date.now();
  if (update) await start("after");
  await until("the order to go out", () => sent > 0, 300);
  say(`order sent ${((Date.now() - repaired) / 1000).toFixed(1)} s after Chrome was free`);
  await until("the bot to finish", async () => !(await bot()).turn, 120);
  const done = await bot();
  check(`every item was added once: ${added.join(", ")}`, [...added].sort().join() === [...ITEMS].sort().join());
  check(`the order was sent once (${sent})`, sent === 1);
  const wrote = done.items.filter((item) => item.kind === "user").length;
  check(`he wrote nothing after the job started (${wrote})`, wrote === (by === "routine" ? 0 : 1));
  check("no card asked him anything", !done.items.some((item) => item.kind === "card" && item.card.type !== "watch"));
  check("nothing is saved any more", !done.stoppedJobs);
  const log = openEventLog(join(home, "events.sqlite"));
  const turns = log.ofTypes(["turn.started", "turn.ended"], 0);
  const saved = log.ofTypes(["jobs.stopped"], 0);
  const works = log.ofTypes(["work.started", "work.ended"], 0);
  log.close();
  check(`two turns: ${turns.map(({ type }) => type).join(", ")}`, turns.length === 4);
  if (by === "helper") check(`a helper did it: ${works.map(({ type }) => type).join(", ")}`, works.length >= 2);
  say(`jobs.stopped: ${saved.map((event) => JSON.stringify("jobs" in event ? event.jobs : [])).join(" -> ")}`);
  const after = done.items.slice(itemsBefore).filter((item) => "text" in item && item.kind !== "user");
  say(`chat after: ${after.map((item) => `[${item.kind}] ${"text" in item ? item.text : ""}`).join(" | ")}`);
} catch (error) {
  failures.push(String(error));
  say(`FAIL ${error}`);
} finally {
  await stop();
  await closeAnotherChrome();
  await closeBotChrome();
  site.stop(true);
  writeFileSync(join(out, "run.txt"), `${lines.join("\n")}\n`);
  console.log(`home ${home}\nreport ${join(out, "run.txt")}`);
}
process.exit(failures.length ? 1 : 0);
