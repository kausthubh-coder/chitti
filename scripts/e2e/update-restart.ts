import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { AppState, ChatItem, ChittiEvent, Command } from "@chitti/core/protocol";
import { openEventLog } from "../../apps/server/src/events/eventLog.ts";
import { chittiChrome } from "../../apps/server/src/logins/chittiChrome.ts";
import { browserProfile } from "../../apps/server/src/screen/browsers.logic.ts";

assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const cut = process.argv.includes("cut");
const helpers = process.argv.includes("sol") ? "sol" : "opus";
const root = resolve(import.meta.dir, "../..");
const botId = "stockroom";
const SHELVES = 8;
const ITEMS = ["Beaker", "Funnel", "Pipette", "Flask", "Burette", "Tongs", "Gloves", "Goggles"];
const FIELDS = { requester: "Rowan Hale", room: "Lab 214", reason: "Restock for the spring titration labs" };
const out = join(root, ".agents", "reports", "update-restart", `${cut ? "cut" : "safe"}-${helpers}`);
mkdirSync(out, { recursive: true });
mkdirSync(join(root, ".chitti-dev"), { recursive: true });
const home = mkdtempSync(join(root, ".chitti-dev", "update-restart-"));
const startedAt = Date.now();
const clock = (at = Date.now()) => `${((at - startedAt) / 1000).toFixed(1).padStart(6)}s`;
const lines: string[] = [];
const say = (line: string) => {
  lines.push(`${clock()}  ${line}`);
  console.log(lines.at(-1));
};

const count = (wing: string, shelf: number) => ((wing.charCodeAt(0) * 7 + shelf * 13) % 40) + 5;
const total = (wing: string) => Array.from({ length: SHELVES }, (_, i) => count(wing, i + 1)).reduce((a, b) => a + b);
const folder = join(home, "bots", botId);
const counted = () =>
  existsSync(join(folder, "counted.txt")) ? readFileSync(join(folder, "counted.txt"), "utf8").trim().split("\n") : [];
const added: string[] = [];
const saved: Record<string, string>[] = [];
const html = (body: string) =>
  new Response(`<!doctype html><meta charset=utf-8>${body}`, { headers: { "content-type": "text/html" } });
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
    if (pathname === "/save") {
      saved.push((await request.json()) as Record<string, string>);
      say(`site: request saved ${JSON.stringify(saved.at(-1))}`);
      return new Response(null, { status: 204 });
    }
    if (pathname !== "/request") return new Response(null, { status: 404 });
    return html(`<title>Supply request</title><h1>Supply request</h1>
      <label>Requester <input id="requester"></label> <label>Room <input id="room"></label><br>
      <label>Reason <textarea id="reason"></textarea></label><br>
      <label>North total <input id="north"></label> <label>South total <input id="south"></label>
      <h2>Items</h2><label>Item <input id="item"></label><button id="add">Add item</button><ul id="list"></ul>
      <button id="save">Save request</button><p id="done"></p>
      <script>
        const text = (id) => document.getElementById(id).value;
        add.onclick = async () => { const v = text("item"); await fetch("/add", { method: "POST", body: v });
          list.append(Object.assign(document.createElement("li"), { textContent: v })); item.value = ""; };
        save.onclick = async () => { await fetch("/save", { method: "POST", body: JSON.stringify(Object.fromEntries(
          ["requester", "room", "reason", "north", "south"].map((id) => [id, text(id)]).concat([["items", [...list.children].map((li) => li.textContent).join(",")]]))) });
          done.textContent = "Saved. Reference SR-4471."; };
      </script>`);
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
const health = () =>
  fetch(`${base}/api/health`, { signal: AbortSignal.timeout(2000) })
    .then((r) => r.json() as Promise<{ version: string; busy: string[] }>)
    .catch(() => null);
async function start(version: string) {
  server = Bun.spawn(["bun", "apps/server/src/main.ts"], {
    cwd: root,
    detached: true,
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
  await until("the server to answer", async () => (await health())?.version === version, 60);
  say(`server ${version} is up`);
}
async function stop() {
  if (!server) return;
  const { pid } = server;
  const began = Date.now();
  process.kill(pid, "SIGTERM");
  const late = setTimeout(() => {
    say("server didn't stop in 20 s, killed");
    process.kill(pid, "SIGKILL");
  }, 20_000);
  await server.exited;
  clearTimeout(late);
  try {
    process.kill(-pid, "SIGKILL");
  } catch {}
  server = null;
  say(`server stopped in ${Date.now() - began} ms`);
}
async function safePoint() {
  const authorization = `Bearer ${readFileSync(join(home, "t3-mcp-token"), "utf8").trim()}`;
  let waitedFor = "";
  await until(
    "a safe point",
    async () => {
      const answer = await fetch(`${base}/api/restart`, { method: "POST", headers: { authorization } });
      const { ready, waitingFor } = (await answer.json()) as { ready: boolean; waitingFor: string[] };
      const why = waitingFor.join(", ");
      if (why && why !== waitedFor) say(`waiting: ${why}`);
      waitedFor = why;
      return ready;
    },
    180,
  );
  say("every bot is at a safe point");
}
const state = async () => (await (await fetch(`${base}/api/state`)).json()) as AppState;
async function until(what: string, done: () => Promise<unknown>, seconds: number) {
  const end = Date.now() + seconds * 1000;
  while (!(await done())) {
    assert(Date.now() < end, `Timed out waiting for ${what}.`);
    await Bun.sleep(300);
  }
}
async function send(command: Command) {
  const response = await fetch(`${base}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ commandId: crypto.randomUUID(), command }),
  });
  const receipt = (await response.json()) as { ok: boolean; error?: string };
  assert(receipt.ok, `${command.type}: ${receipt.error}`);
}
async function form() {
  const chrome = chittiChrome({ profileDir: browserProfile(home, botId) });
  if (!(await chrome.attach())) return "Chrome is closed";
  const page = (await chrome.pages()).find(({ url }) => url.endsWith("/request"));
  if (!page) return "the form's tab is closed";
  const cdp = await chrome.connect(page, AbortSignal.timeout(5000));
  try {
    const read = await cdp.send<{ result: { value: string } }>("Runtime.evaluate", {
      expression: `JSON.stringify({...Object.fromEntries(["requester","room","reason","north","south"].map((id) => [id, document.getElementById(id).value])), items: [...list.children].length})`,
      returnByValue: true,
    });
    return read.result.value;
  } finally {
    cdp.close();
  }
}
function describe(event: ChittiEvent): string | null {
  switch (event.type) {
    case "steps.updated":
    case "lease.changed":
    case "session.usage":
    case "chat.read":
      return null;
    case "item.added": {
      const item: ChatItem = event.item;
      const what =
        "text" in item
          ? item.text
          : item.kind === "card"
            ? `${item.card.type} ${JSON.stringify(item.card).slice(0, 160)}`
            : "";
      return `item.added ${item.kind}: ${String(what).replace(/\s+/g, " ").slice(0, 220)}`;
    }
    default: {
      const { type, seq: _seq, at: _at, ...rest } = event;
      return `${type} ${JSON.stringify(rest).slice(0, 220)}`;
    }
  }
}

process.on("SIGTERM", async () => {
  await stop().catch(() => {});
  const chrome = chittiChrome({ profileDir: browserProfile(home, botId) });
  if (await chrome.attach()) await chrome.quit();
  process.exit(1);
});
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
    job: "Look after the stockroom's shelves and supply requests on the local stockroom site.",
    apps: [],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });
  mkdirSync(folder, { recursive: true });
  const boxes = ["north", "south"].flatMap((wing) =>
    Array.from({ length: SHELVES }, (_, i) => `${wing}-${i + 1}) boxes=${count(wing, i + 1)};;`),
  );
  writeFileSync(
    join(folder, "count.sh"),
    `sleep 6\ncase "$1-$2" in\n${boxes.join("\n")}\n*) echo "no such shelf"; exit 1;;\nesac\necho "$1 $2" >> counted.txt\necho "$1 shelf $2: $boxes boxes"\n`,
  );
  await send({ type: "bot.update", botId, patch: { models: { helpers, effort: "low" } } });
  await send({
    type: "chat.send",
    botId,
    text: `Three things for our stockroom.
1. Give two helpers one wing each, north and south, and let them work while you do the rest. Each wing has ${SHELVES} shelves. For each shelf they run \`sh count.sh <wing> <shelf>\` in your folder, for example \`sh count.sh north 1\`. It takes a few seconds, prints the boxes on that shelf and writes the count in the ledger. One shelf per command, one command at a time, and never count a shelf twice. They report the sum. They don't need Chrome.
2. Meanwhile, in your own Chrome, open ${site.url}request in one tab and fill in Requester "${FIELDS.requester}", Room "${FIELDS.room}" and Reason "${FIELDS.reason}". Then add these items with the Add item button, one item per browser call: ${ITEMS.join(", ")}. Adding an item can't be undone, so never add one twice. Don't reload that tab: it would lose everything.
3. When both helpers have reported, put their sums in North total and South total and press Save request once. It's our own test page, so you don't need to ask me before you add or save. Then tell me the reference.`,
  });
  await until("the job to be halfway", async () => added.length >= 3 && counted().length >= 4, 420);
  const before = await form();
  say(`form before: ${before}`);
  say(`asked for the update with ${added.length} items added and ${counted().length} shelves counted`);
  const asked = Date.now();
  if (!cut) await safePoint();
  await stop();
  say(`safe point and stop took ${((Date.now() - asked) / 1000).toFixed(1)} s`);
  say(`form while stopped: ${await form()}`);
  await start("after");
  await until(
    "the bot to finish",
    async () => {
      const bot = (await state()).bots[botId]!;
      for (const item of bot.items)
        if (item.kind === "card" && item.card.type === "approval" && !item.answer)
          await send({ type: "card.answer", botId, itemId: item.id, answer: { type: "approve" } } as Command);
      return !bot.turn && !bot.works?.length && !bot.queue?.length && saved.length > 0;
    },
    600,
  );
  const bot = (await state()).bots[botId]!;
  check(`every item was added once: ${added.join(", ")}`, [...added].sort().join() === [...ITEMS].sort().join());
  check(`the request was saved once (${saved.length})`, saved.length === 1);
  const wanted = { ...FIELDS, north: String(total("north")), south: String(total("south")) };
  check(
    `what was saved is right`,
    Object.entries(wanted).every(([key, value]) => saved[0]?.[key] === value) && saved[0]?.items === added.join(","),
  );
  check(
    `every shelf was counted once: ${counted().join(", ")}`,
    counted().length === SHELVES * 2 && new Set(counted()).size === SHELVES * 2,
  );
  const log = openEventLog(join(home, "events.sqlite"));
  const ends = log.ofTypes(["work.started", "work.ended", "turn.started", "turn.ended"], 0);
  log.close();
  check(
    `one turn and two workers, start to finish: ${ends.map(({ type }) => type).join(", ")}`,
    ends.length === 6 && ends.every((event) => !("status" in event) || event.status === "completed"),
  );
  const told = bot.items.filter((item) => item.kind === "bot" || item.kind === "note" || item.kind === "error");
  say(`chat: ${told.map((item) => `[${item.kind}] ${item.text}`).join("\n         ")}`);
} catch (error) {
  failures.push(String(error));
  say(`FAIL ${error}`);
} finally {
  await stop().catch(() => {});
  const log = openEventLog(join(home, "events.sqlite"));
  const events = log.since(0).flatMap((event) => {
    const text = describe(event);
    return text ? [`${String(event.seq).padStart(4)} ${clock(event.at)}  ${text}`] : [];
  });
  log.close();
  writeFileSync(join(out, "events.txt"), `${events.join("\n")}\n`);
  writeFileSync(join(out, "run.txt"), `${lines.join("\n")}\n`);
  const chrome = chittiChrome({ profileDir: browserProfile(home, botId) });
  if (await chrome.attach()) await chrome.quit();
  site.stop(true);
  console.log(`home ${home}\nevents ${join(out, "events.txt")}`);
}
process.exit(failures.length ? 1 : 0);
