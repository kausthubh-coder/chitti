import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Command } from "@chitti/core/protocol";
import { type Chitti, createChitti } from "../../apps/server/src/app.ts";
import { botFolder } from "../../apps/server/src/bots/folders.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { CodexHarness } from "../../apps/server/src/harness/codex/codexHarness.ts";
import { prepareCodexHome } from "../../apps/server/src/harness/codex/codexHome.ts";

const manager = process.argv[2];
assert(manager === "astra" || manager === "opus", "Choose the astra or opus manager.");
assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const root = resolve(import.meta.dir, "../../.chitti-dev");
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "worker-team-"));
const botId = "inventory";
const east = randomInt(10000, 50000);
const west = randomInt(50000, 100000);
const reserve = randomInt(100, 1000);
const started = performance.now();
const calls = new Map<string, number>();
const workers = new Map<string, string>();
const reports = new Map<string, string>();
const turns: string[] = [];
let corrected = false;
let earlyReply = false;
let app: Chitti | undefined;
const mcp = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 200,
  async fetch(request) {
    if (!app || new URL(request.url).pathname !== "/mcp") return new Response(null, { status: 404 });
    if (request.method === "POST") {
      const body = await request
        .clone()
        .json()
        .catch(() => null);
      if (body?.method === "tools/call") {
        const name = body.params.name;
        if (!["work", "work_status", "chat_history", "react", "reply"].includes(name)) {
          calls.set("blocked", (calls.get("blocked") ?? 0) + 1);
          return new Response(null, { status: 403 });
        }
        calls.set(name, (calls.get(name) ?? 0) + 1);
      }
    }
    return app.gateway.handle(request);
  },
});

function numbers(text: string) {
  return (text.replaceAll(/(?<=\d),(?=\d{3}\b)/g, "").match(/\d+/g) ?? []).map(Number);
}

try {
  const scope = prepareCodexHome(join(home, "codex"));
  const report = () => {};
  app = createChitti({
    home,
    manager,
    browse: false,
    toolsBaseUrl: mcp.url.origin,
    harnesses: { codex: new CodexHarness(report, undefined, scope), claude: new ClaudeHarness(report, scope.cuaRepl) },
    sharedSkills: join(home, "skills"),
  });
  const chitti = app;
  function dispatch(command: Command) {
    assert.equal(chitti.dispatch(crypto.randomUUID(), command).ok, true, command.type);
  }
  dispatch({
    type: "bot.create",
    id: botId,
    about: "Check warehouse inventory from local stock sheets.",
    apps: [],
    screenAccess: { browser: false, mac: false, downloads: "deny" },
  });
  const files = join(botFolder(home, botId), "files");
  mkdirSync(files, { recursive: true });
  writeFileSync(join(files, "east.txt"), `East warehouse: ${east} notebooks in stock.\n`);
  writeFileSync(join(files, "west.txt"), `West warehouse: ${west} notebooks in stock.\n`);
  app.log.subscribe((event) => {
    if (event.type === "item.added" && event.item.kind === "bot" && reports.size < 2) earlyReply = true;
    if (event.type === "turn.started") turns.push(event.harness);
    if (event.type === "work.started") workers.set(event.workId, event.worker ?? "sol");
    if (event.type === "work.ended")
      reports.set(event.workId, event.status === "completed" ? (event.report ?? "") : "");
  });
  dispatch({
    type: "chat.send",
    botId,
    text: "How many notebooks can we ship if we hold back 50 overall? Assign two independent workers in parallel, one to read files/east.txt and one to read files/west.txt. Have each report just its warehouse and stock count. Leave the reading to them. Only use those local files, no writes, apps or websites. Wait for both reports and send one answer with three labeled counts in order: East, West, available to ship.",
  });
  while (true) {
    assert(performance.now() - started < 140000, "Timed out waiting for inventory.");
    const bot = chitti.log.state().bots[botId]!;
    assert(!bot.items.some((item) => item.kind === "error" || item.kind === "card"), "Unexpected failure or card.");
    if (!corrected && workers.size === 2 && reports.size === 0) {
      dispatch({
        type: "chat.send",
        botId,
        text: `Correction: hold back ${reserve} notebooks in total instead. Use the same two reports. Give only the three labeled counts in the order requested.`,
      });
      corrected = true;
    }
    if (
      !bot.turn &&
      !bot.queue?.length &&
      !chitti.runner.isRunning(botId) &&
      !bot.reports?.length &&
      !bot.works?.length
    )
      break;
    await Bun.sleep(50);
  }
  assert(corrected, "No overlap between two worker assignments.");
  assert(
    turns.length && turns.every((harness) => harness === (manager === "astra" ? "codex" : "claude")),
    "Unexpected manager harness.",
  );
  assert(!earlyReply, "Manager replied before both reports arrived.");
  assert(!calls.has("blocked"), "Unexpected tool request.");
  assert.equal(calls.get("work"), 2);
  assert.equal(workers.size, 2);
  assert.equal(new Set(workers.values()).size, 2);
  assert.equal(reports.size, 2);
  for (const count of [east, west]) {
    assert(
      [...workers.keys()].some((id) => {
        const values = numbers(reports.get(id) ?? "");
        return values.includes(count) && !values.includes(count === east ? west : east);
      }),
      "Missing independent stock report.",
    );
  }
  const replies = chitti.log.state().bots[botId]!.items.flatMap((item) => (item.kind === "bot" ? [item.text] : []));
  assert.equal(replies.length, 1, "Expected one combined answer.");
  const answer = replies[0]!;
  assert.deepEqual(
    numbers(answer),
    [east, west, east + west - reserve],
    "Wrong stock counts or corrected shipping quantity.",
  );
  assert(/east.*west.*(?:available|ship)/is.test(answer), "Missing warehouse or shipping labels.");
  console.log("Verified both stock reports and the corrected shipping quantity.");
} finally {
  console.log(
    JSON.stringify({
      manager,
      turns,
      workers: [...workers.values()],
      reports: reports.size,
      corrected,
      mcp: Object.fromEntries(calls),
      elapsedMs: Math.round(performance.now() - started),
    }),
  );
  await app?.close();
  mcp.stop(true);
  rmSync(home, { recursive: true, force: true });
}
