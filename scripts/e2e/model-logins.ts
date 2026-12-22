import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Command, Subscription } from "@chitti/core/protocol";
import { type Chitti, createChitti } from "../../apps/server/src/app.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import type { HarnessEvent, Limits, TurnRequest, TurnResult } from "../../apps/server/src/harness/harness.ts";

const secondFolder = process.argv[2]?.replace(/^~/, homedir());
assert(secondFolder, "Name the folder of the second Claude login, like ~/.claude-2.");
assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const root = resolve(import.meta.dir, "../..");
mkdirSync(join(root, ".chitti-dev"), { recursive: true });
const home = mkdtempSync(join(root, ".chitti-dev", "logins-"));
const signedOutFolder = join(home, "logins", "signed-out");
mkdirSync(signedOutFolder, { recursive: true });
const botId = "stock";
const files = join(home, "bots", botId, "files");
const turns: string[] = [];
const cutAfterAction = new Set<string>();
const spentUntil = new Map<string, number>();

class LimitedClaude extends ClaudeHarness {
  constructor(private readonly login: Subscription) {
    super((line) => console.log(`[${login.id}] ${line}`), null, login.folder);
  }
  override async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    turns.push(this.login.id);
    if (!cutAfterAction.delete(this.login.id)) return super.run(request, emit);
    const cut = new AbortController();
    const watch = setInterval(() => received().length && cut.abort(), 20);
    const result = await super.run({ ...request, signal: AbortSignal.any([request.signal, cut.signal]) }, emit);
    clearInterval(watch);
    assert(cut.signal.aborted, "The first login finished before its limit.");
    emit({ type: "limits", limits: this.spent()! });
    return { ...result, status: "failed", error: "Claude usage limit reached.", failure: "limit" };
  }
  private spent(): Limits | null {
    const resetsAt = spentUntil.get(this.login.id) ?? 0;
    if (Date.now() >= resetsAt) return null;
    const window = { id: "five_hour", label: "5-hour", usedPercent: 100, resetsAt };
    return { harness: "claude", windows: [window], blocked: true, at: Date.now() };
  }
  override async limits() {
    return this.spent() ?? super.limits();
  }
  override async account() {
    return this.login.folder === signedOutFolder ? null : super.account();
  }
}

const received = () => {
  try {
    return readFileSync(join(files, "received.log"), "utf8").trim().split("\n").filter(Boolean);
  } catch {
    return [];
  }
};
const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("") });
const port = probe.port;
await probe.stop(true);
let server: Bun.Server<undefined> | null = null;
function start(): Chitti {
  const app = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    harnesses: {},
    openHarness: (login) => new LimitedClaude(login),
    sharedSkills: join(home, "skills"),
    report: (line) => console.log(line),
  });
  server = Bun.serve({ port, hostname: "127.0.0.1", idleTimeout: 0, fetch: (request) => app.gateway.handle(request) });
  return app;
}
async function until(done: () => boolean, what: string, seconds = 150) {
  const end = Date.now() + seconds * 1000;
  while (!done()) {
    assert(Date.now() < end, `Timed out waiting for ${what}.`);
    await Bun.sleep(100);
  }
}
let app = start();
const send = (command: Command) => assert.equal(app.dispatch(crypto.randomUUID(), command).ok, true, command.type);
const replies = () => app.log.state().bots[botId]!.items.flatMap((item) => (item.kind === "bot" ? [item.text] : []));
const idle = () => until(() => !app.runner.isRunning(botId), "the bot to finish");
async function ask(text: string) {
  const before = replies().length;
  send({ type: "chat.send", botId, text });
  await until(() => replies().length > before, "a reply");
  await idle();
  const said = replies().slice(before);
  console.log(`he: ${text}\nbot: ${said.join("\n     ")}\n`);
  return said;
}
const pass = (what: string) => console.log(`PASS ${what}\n`);

try {
  app.log.append({
    type: "subscriptions.changed",
    subscriptions: [
      { id: "claude", harness: "claude", name: "Claude", folder: null },
      { id: "claude-2", harness: "claude", name: "Claude 2", folder: secondFolder },
    ],
  });
  await app.close({ restarting: true });
  await server!.stop(true);
  app = start();
  send({ type: "bot.create", id: botId, about: "Keeps the lab's stock count.", apps: [] });
  await app.runner.refreshLimits();
  const { subscriptions } = await app.subscriptions.view();
  for (const { id, plan, signedIn, windows } of subscriptions)
    console.log(id, plan, signedIn, windows.map((w) => `${w.label} ${w.usedPercent}%`).join(", "));
  assert(
    subscriptions.every(({ signedIn, backAt }) => signedIn && !backAt),
    "Both logins need room.",
  );

  const stock = 100 + Math.floor(Math.random() * 900);
  mkdirSync(files, { recursive: true });
  writeFileSync(join(files, "stock.txt"), `Beakers in stock: ${stock}\n`);

  spentUntil.set("claude", Date.now() + 3_600_000);
  cutAfterAction.add("claude");
  const first = await ask(
    "A delivery of 10 beakers came in. Count it in our own tally: run exactly `echo 'beakers +10' >> files/received.log`, once. Every line is added up, so a second one would count the delivery twice. After that, read files/stock.txt and tell me how many beakers were in stock before it.",
  );
  assert.deepEqual(turns, ["claude", "claude-2"]);
  assert.deepEqual(received(), ["beakers +10"]);
  assert.equal(first.length, 1);
  assert(first[0]!.includes(String(stock)), "The second login did not finish the request.");
  assert(!/limit|login|log in|claude/i.test(first[0]!), "He was told about the switch.");
  pass("a limit right after the action: the next login finished the request and the delivery was counted once");

  turns.length = 0;
  const second = await ask("What did you just count, and how many? Only the item and the number.");
  assert.deepEqual(turns, ["claude-2"]);
  assert.match(second[0]!, /beaker/i);
  assert.match(second[0]!, /10/);
  pass("a limit before the turn: it went straight to the next login");

  turns.length = 0;
  const back = Date.now() + 25_000;
  spentUntil.set("claude-2", back);
  await app.runner.refreshLimits();
  const waiting = await ask("And how many beakers were in stock before that delivery? Just the number.");
  assert.equal(waiting.length, 1);
  assert.match(waiting[0]!, /back|again/i);
  assert.deepEqual(turns, []);
  await app.close({ restarting: true });
  await server!.stop(true);
  app = start();
  const known = replies().length;
  await until(() => replies().length > known, "the queued message to be answered after the restart");
  await idle();
  const resumed = replies().slice(known);
  console.log(`bot, after a restart and the reset: ${resumed.join("\n")}\n`);
  assert(Date.now() >= back, "It answered before the reset.");
  assert.deepEqual(turns, ["claude-2"]);
  assert.equal(resumed.length, 1);
  assert(resumed[0]!.includes(String(stock)));
  pass("every login out, a restart, and the queue resumed by itself at the reset");

  turns.length = 0;
  app.log.append({
    type: "subscriptions.changed",
    subscriptions: [
      { id: "claude-3", harness: "claude", name: "Claude 3", folder: signedOutFolder },
      { id: "claude", harness: "claude", name: "Claude", folder: null },
    ],
  });
  await app.close({ restarting: true });
  await server!.stop(true);
  app = start();
  spentUntil.clear();
  await app.runner.refreshLimits();
  const last = await ask("Which item was delivered today, and how many were in stock before it? One short line.");
  console.log("turns:", turns.join(" → "));
  assert.deepEqual(turns, ["claude-3", "claude"]);
  assert.match(last.at(-1)!, /beaker/i);
  assert(last.at(-1)!.includes(String(stock)), "The first login did not hear what the second one did.");
  assert.deepEqual(received(), ["beakers +10"]);
  pass("a signed-out login: the next one answered and knew what the other login had done");

  const project = home.replaceAll(/[^a-zA-Z0-9]/g, "-");
  const models = new Set<string>();
  for (const folder of [join(homedir(), ".claude"), secondFolder])
    for (const name of readdirSync(join(folder, "projects")).filter((name) => name.startsWith(project)))
      for (const file of readdirSync(join(folder, "projects", name)).filter((file) => file.endsWith(".jsonl")))
        for (const [, model] of readFileSync(join(folder, "projects", name, file), "utf8").matchAll(
          /"model":"(claude-[^"]+)"/g,
        ))
          models.add(`${folder.split("/").at(-1)} ${model}`);
  console.log("models:", [...models].join(", "));
} catch (error) {
  console.log("turns:", turns.join(" → "));
  for (const event of app.log.since(0).slice(-25)) console.log(event.type, JSON.stringify(event).slice(0, 300));
  throw error;
} finally {
  await app.close();
  await server?.stop(true);
  rmSync(home, { recursive: true, force: true });
}
process.exit(0);
