import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot } from "@chitti/core/protocol";
import { createCards } from "../cards/cards.ts";
import { openEventLog } from "../events/eventLog.ts";
import { pluginGate } from "../plugins/plugins.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { createT3 } from "./t3.ts";
import { t3Tools } from "./t3Tools.ts";

const FAKE_T3 = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const dir = import.meta.dir;
const statePath = join(dir, "state.json");
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { threads: {}, messages: {} };
const args = process.argv.slice(2);
const stdin = args.at(-1) === "-" ? await new Response(Bun.stdin.stream()).text() : null;
appendFileSync(join(dir, "calls.log"), JSON.stringify({ args, stdin }) + "\\n");
console.log("[01:49:24.532] WARN (#20): Database migration history diverges from this build {");
const out = (value) => { writeFileSync(statePath, JSON.stringify(state)); console.log(JSON.stringify(value)); };
const [group, verb] = args;
const target = args.slice(2).find((a) => !a.startsWith("-"));
if (group === "thread" && verb === "start") {
  const id = "mcp:t" + (Object.keys(state.threads).length + 1);
  state.threads[id] = { threadId: id, title: stdin.split("\\n")[0], status: "running", pendingRequestCount: 0, pullRequests: [], linkedPullRequest: null, providerInstanceId: "claudeAgent", model: "claude-opus-5-5", worktreePath: null, branch: null, updatedAt: "2026-10-28T06:00:00.000Z" };
  state.messages[id] = [{ role: "user", text: stdin }];
  out({ threadId: id, projectId: "p1", runId: "r1" });
} else if (group === "thread" && verb === "show") {
  const thread = state.threads[target];
  if (!thread) { console.error("Thread not found"); process.exit(1); }
  out({ thread, messages: state.messages[target].slice(-Number(args[args.indexOf("--messages") + 1] || 3)) });
} else if (group === "thread" && verb === "send") {
  state.threads[target].status = "running";
  state.messages[target].push({ role: "user", text: stdin });
  out({ threadId: target, runId: "r2" });
} else if (group === "thread" && verb === "list") {
  out(Object.values(state.threads));
} else { console.error("unknown command"); process.exit(2); }
`;

const cto: Bot = {
  id: "cto",
  color: "teal",
  blob: 0,
  about: "",
  task: "",
  apps: ["plugin.t3"],
  skills: [],
  createdAt: 0,
};

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "chitti-t3-"));
  const bin = join(dir, "t3");
  writeFileSync(join(dir, "fake.ts"), FAKE_T3);
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${join(dir, "fake.ts")}" "$@"\n`);
  chmodSync(bin, 0o755);
  mkdirSync(join(dir, "dev", "kriyan"), { recursive: true });
  const log = openEventLog(join(dir, "e.sqlite"));
  log.append({ type: "bot.created", bot: cto });
  log.append({ type: "plugin.set", plugin: "t3", on: true });
  let n = 0;
  const newId = () => `id${++n}`;
  const cards = createCards(log, newId);
  const told: { botId: string; text: string }[] = [];
  const t3 = createT3(
    { bin, baseDir: null, projects: join(dir, "dev"), model: "claudeAgent/claude-opus-5-5" },
    { log, tell: (botId, text) => told.push({ botId, text }) },
  );
  const tools = Object.fromEntries(
    t3Tools({ log, gate: pluginGate(log, cards, newId), t3: () => t3 }).map((t) => [t.name, t]),
  );
  const ctx = { botId: "cto", signal: new AbortController().signal };
  const state = () => JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
  const setState = (s: unknown) => writeFileSync(join(dir, "state.json"), JSON.stringify(s));
  const calls = () =>
    readFileSync(join(dir, "calls.log"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { args: string[]; stdin: string | null });
  return { dir, log, cards, told, t3, tools, ctx, state, setState, calls };
}

test("T3 tools show up only for bots he gave T3 Code to, while it's on", async () => {
  const { log, cards } = setup();
  log.append({ type: "bot.created", bot: { ...cto, id: "school", apps: [] } });
  const gateway = createToolGateway(
    "http://127.0.0.1:1",
    t3Tools({ log, gate: pluginGate(log, cards, () => "x"), t3: () => null }),
  );
  const names = async (botId: string) => {
    const { url, token } = gateway.endpoint(botId, "manager");
    const res = await gateway.handle(
      new Request(url, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
    );
    return ((await res.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
  };
  expect(await names("cto")).toEqual(["t3_threads", "t3_thread", "t3_start", "t3_send", "t3_merge"]);
  expect(await names("school")).toEqual([]);
  log.append({ type: "plugin.set", plugin: "t3", on: false });
  expect(await names("cto")).toEqual([]);
  log.close();
});

test("cto starts a thread in a worktree on Opus and hears when it opens a PR, then when it's merged", async () => {
  const { dir, log, told, t3, tools, ctx, state, setState, calls } = setup();
  const brief = "Fix the login bug\nDone when the login test passes. Open a PR and stop.";
  expect(await tools.t3_start!.run({ project: "kriyan", task: brief, worktree: "main" }, ctx)).toBe(
    "Started thread mcp:t1 in kriyan. You'll get a [T3] message when it finishes, needs him, or opens a PR.",
  );
  expect(calls()[0]).toEqual({
    args: [
      "thread",
      "start",
      "--json",
      "--worktree",
      "main",
      "--provider",
      "claudeAgent",
      "--model",
      "claude-opus-5-5",
      join(dir, "dev", "kriyan"),
      "-",
    ],
    stdin: brief,
  });
  expect(log.state().t3Threads["mcp:t1"]).toMatchObject({ botId: "cto", project: "kriyan", status: "running" });

  await t3.poll();
  expect(told).toEqual([]);

  const s = state();
  s.threads["mcp:t1"].status = "completed";
  s.threads["mcp:t1"].pullRequests = [{ url: "https://github.com/k/kriyan/pull/7", number: 7, state: "open" }];
  s.messages["mcp:t1"].push({ role: "assistant", text: "PR #7 is up; the login test passes." });
  setState(s);
  await t3.poll();
  expect(told).toEqual([
    {
      botId: "cto",
      text: '[T3] T3 thread "Fix the login bug" (mcp:t1) in kriyan opened PR #7 and finished its turn (completed). https://github.com/k/kriyan/pull/7\nIts last message:\nPR #7 is up; the login test passes.',
    },
  ]);

  s.threads["mcp:t1"].pullRequests[0].state = "merged";
  setState(s);
  await t3.poll();
  expect(told.at(-1)!.text).toBe(
    '[T3] T3 thread "Fix the login bug" (mcp:t1) in kriyan: PR #7 is merged. https://github.com/k/kriyan/pull/7',
  );
  const checks = calls().length;
  await t3.poll();
  expect(calls().length).toBe(checks);
  log.close();
});

test("a project that isn't a folder under ~/dev is refused before T3 runs", async () => {
  const { tools, ctx } = setup();
  await expect(tools.t3_start!.run({ project: "nope", task: "Do something useful here" }, ctx)).rejects.toThrow(
    /No project folder at .*\/dev\/nope\./,
  );
});

test("merging asks him first, and only an approval sends the merge message", async () => {
  const { log, cards, tools, ctx, state, setState, calls } = setup();
  await tools.t3_start!.run({ project: "kriyan", task: "Add a dark mode toggle", worktree: "main" }, ctx);
  const s = state();
  s.threads["mcp:t1"].status = "completed";
  s.threads["mcp:t1"].pullRequests = [{ url: "https://github.com/k/kriyan/pull/9", number: 9, state: "open" }];
  setState(s);

  const asking = tools.t3_merge!.run({ thread: "mcp:t1" }, ctx);
  await Bun.sleep(20);
  const card = log.state().bots.cto!.items.findLast((i) => i.kind === "card");
  expect(card).toMatchObject({
    kind: "card",
    card: {
      type: "approval",
      title: "Merge PR #9?",
      rows: [
        ["Thread", "Add a dark mode toggle"],
        ["Pull request", "https://github.com/k/kriyan/pull/9"],
      ],
    },
  });
  expect(calls().some((c) => c.args[1] === "send")).toBe(false);
  cards.deliver(card!.id, { type: "approve" });
  expect(await asking).toBe("Asked mcp:t1 to merge PR #9. You'll get a [T3] message when it's merged.");
  const send = calls().find((c) => c.args[1] === "send")!;
  expect(send.args).toEqual(["thread", "send", "--json", "mcp:t1", "-"]);
  expect(send.stdin).toStartWith("Kausthubh approved merging PR #9 (https://github.com/k/kriyan/pull/9).");
  expect(log.state().t3Threads["mcp:t1"]!.status).toBe("running");
  log.close();
});

test("a Never rule on reading stops both read tools before T3 runs", async () => {
  const { dir, log, tools, ctx } = setup();
  log.append({ type: "rule.set", app: "plugin.t3", group: "read", action: "never" });
  const refusal = `Kausthubh's rules don't allow "Read threads". Tell him what you wanted to do instead.`;
  expect(await tools.t3_threads!.run({ project: "kriyan" }, ctx)).toBe(refusal);
  expect(await tools.t3_thread!.run({ thread: "mcp:t1" }, ctx)).toBe(refusal);
  expect(await Bun.file(join(dir, "calls.log")).exists()).toBe(false);
  log.close();
});
