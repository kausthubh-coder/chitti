import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { AppState, ChatItem, ChittiEvent, Command } from "@chitti/core/protocol";
import { openDeviceStore } from "../../apps/server/src/devices/deviceStore.ts";
import { testPasskey } from "../../apps/server/src/devices/webauthn.fixture.ts";
import { openEventLog } from "../../apps/server/src/events/eventLog.ts";
import { chittiChrome } from "../../apps/server/src/logins/chittiChrome.ts";
import { browserProfile } from "../../apps/server/src/screen/browsers.logic.ts";

assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const cut = process.argv.includes("cut");
const helpers = process.argv.includes("sol") ? "sol" : "opus";
const root = resolve(import.meta.dir, "../..");
const botId = "stockroom";
const PUBLIC_ORIGIN = "https://chitti.example.test";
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
const WINGS = ["north", "south"];
const counted: string[] = [];
const wings: Record<string, string>[] = [];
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
    if (pathname === "/count") {
      counted.push(await request.text());
      say(`site: counted ${counted.at(-1)}`);
      return new Response(null, { status: 204 });
    }
    if (pathname === "/wing") {
      wings.push((await request.json()) as Record<string, string>);
      say(`site: wing sent ${JSON.stringify(wings.at(-1))}`);
      return new Response(null, { status: 204 });
    }
    const wing = WINGS.find((name) => pathname === `/${name}`);
    if (wing) {
      const shelves = Array.from({ length: SHELVES }, (_, i) => `<li>Shelf ${i + 1}: ${count(wing, i + 1)} boxes`);
      return html(`<title>Count sheet, ${wing} wing</title><h1>Count sheet, ${wing} wing</h1><ul>${shelves.join("")}</ul>
      <label>Counted by <input id="by"></label><h2>Counts</h2>
      <label>Shelf <input id="shelf"></label> <label>Boxes <input id="boxes"></label><button id="add">Add count</button>
      <ol id="list"></ol><label>Total <input id="total"></label><button id="send">Send sheet</button><p id="done"></p>
      <script>
        const text = (id) => document.getElementById(id).value;
        add.onclick = async () => { const v = text("shelf") + ": " + text("boxes"); await fetch("/count", { method: "POST", body: "${wing} " + v });
          list.append(Object.assign(document.createElement("li"), { textContent: v })); shelf.value = boxes.value = ""; };
        send.onclick = async () => { await fetch("/wing", { method: "POST", body: JSON.stringify({ wing: "${wing}", by: text("by"), total: text("total"),
          counts: [...list.children].map((li) => li.textContent).join(",") }) }); done.textContent = "Sent."; };
      </script>`);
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
const deviceStore = openDeviceStore(join(home, "device-auth.sqlite"), new URL(PUBLIC_ORIGIN).hostname);
const { code } = deviceStore.issueCode();
deviceStore.close();
const asDevice: Record<string, string> = {
  "x-chitti-public-origin": PUBLIC_ORIGIN,
  origin: PUBLIC_ORIGIN,
  "x-chitti": "1",
  "content-type": "application/json",
};
const post = (path: string, body: object, headers = asDevice) =>
  fetch(`${base}${path}`, { method: "POST", headers, body: JSON.stringify(body) });
async function enrollDevice() {
  const options = await post("/api/device-auth/enroll/options", { code, name: "Test browser" });
  assert(options.ok, `enroll options: ${options.status}`);
  const { flow, options: asked } = (await options.json()) as { flow: string; options: { challenge: string } };
  const credential = testPasskey(PUBLIC_ORIGIN).register(asked.challenge);
  const done = await post("/api/device-auth/enroll/verify", { flow, credential });
  assert(done.ok, `enroll: ${done.status}`);
  asDevice.cookie = done.headers.get("set-cookie")!.split(";")[0]!;
}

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
      CHITTI_TRUST_LOCAL: "",
      CHITTI_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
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
  const refusals = [
    (await post("/api/restart", {}, { ...asDevice, authorization })).status,
    (await post("/api/restart", {}, {})).status,
    (await post("/api/restart", {}, { authorization: "Bearer wrong" })).status,
  ];
  check(`refused for the public address, no token, a wrong token: ${refusals}`, refusals.join() === "403,401,401");
  let waitedFor = "";
  await until(
    "a safe point",
    async () => {
      const answer = await post("/api/restart", {}, { authorization });
      assert(answer.ok, `asking for a safe point got ${answer.status}`);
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
const state = async () => (await (await fetch(`${base}/api/state`, { headers: asDevice })).json()) as AppState;
async function until(what: string, done: () => Promise<unknown>, seconds: number) {
  const end = Date.now() + seconds * 1000;
  while (!(await done())) {
    assert(Date.now() < end, `Timed out waiting for ${what}.`);
    await Bun.sleep(300);
  }
}
async function send(command: Command) {
  const response = await post("/api/commands", { commandId: crypto.randomUUID(), command });
  const receipt = (await response.json()) as { ok: boolean; error?: string };
  assert(receipt.ok, `${command.type}: ${receipt.error}`);
}
async function forms() {
  const chrome = chittiChrome({ profileDir: browserProfile(home, botId) });
  if (!(await chrome.attach())) return ["Chrome is closed"];
  const pages = (await chrome.pages()).filter(({ url }) => url.startsWith(site.url.href));
  return Promise.all(
    pages.map(async (page) => {
      const cdp = await chrome.connect(page, AbortSignal.timeout(5000));
      try {
        const read = await cdp.send<{ result: { value: string } }>("Runtime.evaluate", {
          expression: `location.pathname + " " + JSON.stringify({...Object.fromEntries([...document.querySelectorAll("input,textarea")].flatMap((field) => field.value ? [[field.id, field.value]] : [])), added: [...list.children].length})`,
          returnByValue: true,
        });
        return read.result.value;
      } finally {
        cdp.close();
      }
    }),
  ).then((read) => read.sort());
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
  await enrollDevice();
  await send({
    type: "bot.create",
    id: botId,
    job: "Look after the stockroom's shelves and supply requests on the local stockroom site.",
    apps: [],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });
  await send({ type: "bot.update", botId, patch: { models: { helpers, effort: "low" } } });
  await send({
    type: "chat.send",
    botId,
    text: `Three things for our stockroom.
1. Give two helpers one wing each and let them work while you do the rest. Each opens its own count sheet in its own tab, ${WINGS.map((wing) => `${site.url}${wing}`).join(" and ")}, and fills in Counted by with "Rowan". Each sheet lists ${SHELVES} shelves. For every shelf they type its number and its boxes and press Add count, one shelf per browser call, never the same shelf twice. Then they fill in Total and press Send sheet once. They report the total. Nobody reloads a sheet: it would lose everything.
2. Meanwhile, in your own Chrome, open ${site.url}request in one tab and fill in Requester "${FIELDS.requester}", Room "${FIELDS.room}" and Reason "${FIELDS.reason}". Then add these items with the Add item button, one item per browser call: ${ITEMS.join(", ")}. Adding an item can't be undone, so never add one twice. Don't reload that tab: it would lose everything.
3. When both helpers have reported, put their sums in North total and South total and press Save request once. It's our own test page, so you don't need to ask me before you add or save. Then tell me the reference.`,
  });
  await until("the job to be halfway", async () => added.length >= 3 && counted.length >= 4, 420);
  const before = await forms();
  say(`forms before:\n         ${before.join("\n         ")}`);
  say(`asked for the update with ${added.length} items added and ${counted.length} shelves counted`);
  const asked = Date.now();
  if (!cut) await safePoint();
  await stop();
  say(`safe point and stop took ${((Date.now() - asked) / 1000).toFixed(1)} s`);
  const whileStopped = await forms();
  say(`forms while stopped:\n         ${whileStopped.join("\n         ")}`);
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
  const sheet = (wing: string) => Array.from({ length: SHELVES }, (_, i) => `${i + 1}: ${count(wing, i + 1)}`);
  const all = WINGS.flatMap((wing) => sheet(wing).map((line) => `${wing} ${line}`));
  check(`every shelf was counted once: ${counted.join(", ")}`, [...counted].sort().join() === all.sort().join());
  check(
    `each count sheet was sent once and is right`,
    wings.length === 2 &&
      WINGS.every((name) =>
        wings.some(
          ({ wing, by, counts, total: sum }) =>
            wing === name &&
            by === "Rowan" &&
            sum === String(total(name)) &&
            counts?.split(",").sort().join() === sheet(name).sort().join(),
        ),
      ),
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
