import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { AppState, Command } from "@chitti/core/protocol";
import { openEventLog } from "../../apps/server/src/events/eventLog.ts";
import { chittiChrome } from "../../apps/server/src/logins/chittiChrome.ts";
import { browserProfile } from "../../apps/server/src/screen/browsers.logic.ts";

assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const root = resolve(import.meta.dir, "../..");
const botId = "applier";
const COUNT = 6;
const SUBMIT_MS = 12_000;
const PERMIT = "Teal card, valid to 2029";
const START = "14 September";
const out = join(root, ".agents", "reports", "deliver-once");
mkdirSync(out, { recursive: true });
mkdirSync(join(root, ".chitti-dev"), { recursive: true });
const home = mkdtempSync(join(root, ".chitti-dev", "deliver-once-"));
const claudeFolder = process.env.E2E_CLAUDE_FOLDER?.replace(/^~/, homedir()) ?? null;
const startedAt = Date.now();
const lines: string[] = [];
const say = (line: string) => {
  lines.push(`${((Date.now() - startedAt) / 1000).toFixed(1).padStart(6)}s  ${line}`);
  console.log(lines.at(-1));
};
const failures: string[] = [];
const check = (what: string, ok: boolean) => {
  say(`${ok ? "PASS" : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

const submitted: Record<string, string>[] = [];
let submitting = 0;
const needs = (n: number) => [...(n > 2 ? ["permit"] : []), ...(n > 4 ? ["start"] : [])];
const site = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 60,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/submit") {
      const form = (await request.json()) as Record<string, string>;
      submitting = Number(form.application);
      say(`site: application ${submitting} is being submitted`);
      await Bun.sleep(SUBMIT_MS);
      submitted.push(form);
      submitting = 0;
      say(`site: submitted ${JSON.stringify(form)}`);
      return new Response(null, { status: 204 });
    }
    const n = Number(pathname.match(/^\/application\/(\d)$/)?.[1]);
    if (!n) return new Response(null, { status: 404 });
    const labels: Record<string, string> = { name: "Name", permit: "Work permit", start: "Start date" };
    const fields = ["name", ...needs(n)];
    return new Response(
      `<!doctype html><meta charset=utf-8><title>Application ${n}</title><h1>Practice application ${n}</h1>
      ${fields.map((id) => `<label>${labels[id]} <input id="${id}"></label><br>`).join("")}
      <button id="submit">Submit</button><p id="done"></p>
      <script>
        submit.onclick = async () => { submit.disabled = true; done.textContent = "Submitting, this takes a while";
          const form = { application: "${n}" }; for (const field of document.querySelectorAll("input")) form[field.id] = field.value;
          await fetch("/submit", { method: "POST", body: JSON.stringify(form) }); done.textContent = "Submitted"; };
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
  subscriptions: [{ id: "claude", harness: "claude", name: "Claude", folder: claudeFolder }],
});
seed.close();

let server: Bun.Subprocess | null = null;
const post = (path: string, body: object, headers: Record<string, string> = {}) =>
  fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-chitti": "1", ...headers },
    body: JSON.stringify(body),
  });
async function until(what: string, done: () => unknown, seconds: number) {
  const end = Date.now() + seconds * 1000;
  while (!(await done())) {
    assert(Date.now() < end, `Timed out waiting for ${what}.`);
    await Bun.sleep(200);
  }
}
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
  const health = () => fetch(`${base}/api/health`).then((r) => r.json() as Promise<{ version: string }>);
  await until("the server", async () => (await health().catch(() => null))?.version === version, 60);
  say(`server ${version} is up`);
}
async function stop() {
  if (!server) return;
  const { pid } = server;
  process.kill(pid, "SIGTERM");
  const late = setTimeout(() => process.kill(pid, "SIGKILL"), 20_000);
  await server.exited;
  clearTimeout(late);
  try {
    process.kill(-pid, "SIGKILL");
  } catch {}
  server = null;
}
async function deploy() {
  const authorization = `Bearer ${readFileSync(join(home, "t3-mcp-token"), "utf8").trim()}`;
  await until(
    "a safe point",
    async () => ((await (await post("/api/restart", {}, { authorization })).json()) as { ready: boolean }).ready,
    180,
  );
  await stop();
  say("stopped at a safe point");
  await start("after");
}
const state = async () => ((await (await fetch(`${base}/api/state`)).json()) as AppState).bots[botId]!;
async function send(command: Command) {
  const receipt = (await (await post("/api/commands", { commandId: crypto.randomUUID(), command })).json()) as {
    ok: boolean;
    error?: string;
  };
  assert(receipt.ok, `${command.type}: ${receipt.error}`);
}
const question = async (about: RegExp) =>
  (await state()).items.find(
    (item) => item.kind === "card" && !item.answer && item.card.type !== "watch" && about.test(JSON.stringify(item)),
  );
async function answer(about: RegExp, text: string) {
  const card = await question(about);
  assert(card, `No open question about ${about}.`);
  await send({ type: "card.answer", botId, itemId: card.id, answer: { type: "values", values: { answer: text } } });
  say(`answered "${text}" while application ${submitting} is being submitted`);
}
function transcripts() {
  const projects = join(claudeFolder ?? join(homedir(), ".claude"), "projects");
  const folder = readdirSync(projects).find((name) => name.includes(home.split("/").at(-1)!) && name.endsWith(botId));
  assert(folder, "No Claude transcript was found.");
  return readdirSync(join(projects, folder))
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) =>
      readFileSync(join(projects, folder, name), "utf8")
        .split("\n")
        .filter(Boolean),
    );
}

try {
  await start("before");
  await send({
    type: "bot.create",
    id: botId,
    job: "Fill in practice applications on the local test site.",
    apps: [],
    screenAccess: { browser: true, mac: false, downloads: "deny" },
  });
  await send({ type: "bot.update", botId, patch: { models: { effort: "low" } } });
  await send({
    type: "chat.send",
    botId,
    text: `Fill in and submit ${COUNT} practice applications on our own test site, in order: ${site.url}application/1 to ${site.url}application/${COUNT}. The name is Rowan Hale. You don't know my work permit or my start date. Ask me both right now with ask_question, one question each, then start on the applications without waiting: 1 and 2 need neither, 3 and 4 need the permit, 5 and 6 need both. Do them yourself, one at a time. Press Submit once and wait in that same browser call until the page says Submitted, which takes about ${SUBMIT_MS / 1000} seconds. It's a test page, so don't ask me before you submit. Tell me when all ${COUNT} are in.`,
  });
  await until("both questions and the first submit", async () => submitting === 1 && (await question(/start/i)), 240);
  await answer(/permit/i, PERMIT);
  await until("the permit to be used", () => submitted.some(({ permit }) => permit), 300);
  await deploy();
  await until("a submit after the update", () => submitting > 0, 180);
  await answer(/start/i, START);
  await until("the bot to finish", async () => !(await state()).turn, 400);
  const bot = await state();

  const wanted = Array.from({ length: COUNT }, (_, i) => ({
    application: String(i + 1),
    name: "Rowan Hale",
    ...(needs(i + 1).includes("permit") ? { permit: PERMIT } : {}),
    ...(needs(i + 1).includes("start") ? { start: START } : {}),
  }));
  check("every application was submitted once, in order, with his answers", Bun.deepEquals(submitted, wanted));
  const log = openEventLog(join(home, "events.sqlite"));
  const turns = log.ofTypes(["turn.started", "turn.ended"], 0);
  log.close();
  check(
    `one turn from start to finish: ${turns.map((event) => `${event.type}${"status" in event ? ` ${event.status}` : ""}`)}`,
    turns.length === 2 && turns.at(-1)!.type === "turn.ended",
  );
  check("nothing is left in the queue", !bot.queue?.length);
  const heard = transcripts();
  for (const text of [PERMIT, START]) {
    const deliveries = heard.filter((line) => {
      const { type, message, attachment } = JSON.parse(line);
      return (
        (type === "user" || type === "attachment") &&
        JSON.stringify(message?.content ?? attachment).includes("[Card answer delivery") &&
        line.includes(text)
      );
    });
    check(`Claude read "${text}" once (${deliveries.length})`, deliveries.length === 1);
  }
  for (const words of ["STOP what you are doing", "doesn't want to take this action", "interrupted before a result"])
    check(`no call told the bot "${words}"`, !heard.some((line) => line.includes(words)));
  const told = bot.items.flatMap((item) =>
    item.kind === "bot" || item.kind === "note" || item.kind === "error" ? [`[${item.kind}] ${item.text}`] : [],
  );
  say(`chat: ${told.join("\n         ")}`);
  check("the bot never says it paused or was stopped", !told.some((text) => /paus|stopp/i.test(text)));
} catch (error) {
  failures.push(String(error));
  say(`FAIL ${error}`);
} finally {
  await stop().catch(() => {});
  writeFileSync(join(out, "run.txt"), `${lines.join("\n")}\n`);
  const chrome = chittiChrome({ profileDir: browserProfile(home, botId) });
  if (await chrome.attach()) await chrome.quit();
  site.stop(true);
  console.log(`home ${home}`);
}
process.exit(failures.length ? 1 : 0);
