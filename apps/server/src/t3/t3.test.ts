import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot } from "@chitti/core/protocol";
import { threadCard } from "@chitti/core/t3Card.logic";
import { botSkillNames, ensureBotFolder } from "../bots/folders.ts";
import { createCards } from "../cards/cards.ts";
import { closeCard } from "../cards/ledger.ts";
import { openEventLog } from "../events/eventLog.ts";
import { pluginGate } from "../plugins/plugins.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { createT3, STOP_MESSAGE, type T3Options } from "./t3.ts";
import { t3Tools } from "./t3Tools.ts";

const FAKE_T3 = `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const dir = import.meta.dir;
const statePath = join(dir, "state.json");
const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")) : { projects: [], threads: {}, messages: {} };
const args = process.argv.slice(2);
const stdin = args.at(-1) === "-" ? await new Response(Bun.stdin.stream()).text() : null;
appendFileSync(join(dir, "calls.log"), JSON.stringify({ args, stdin }) + "\\n");
console.log("[01:49:24.532] WARN (#20): Database migration history diverges from this build {");
const save = () => writeFileSync(statePath, JSON.stringify(state));
const fail = (text) => { console.error("[15:47:45.024] ERROR (#1): " + text + "\\n    at file:///t3.mjs:3:9018"); process.exit(1); };
const flag = (name) => args[args.indexOf(name) + 1];
const run = (id, n) => "run:thread:" + id + ":ordinal:" + n;
const [group, verb] = args;
if (group === "project" && verb === "add") {
  state.projects.push(args.at(-1));
  save();
  console.log("Added project p1");
} else if (group === "thread" && verb === "list") {
  if (!state.projects.includes(flag("--project"))) fail("No T3 Code project matches '" + flag("--project") + "'.");
  console.log(JSON.stringify(Object.values(state.threads)));
} else if (group === "thread" && verb === "start") {
  if (state.failStart) fail(state.failStart);
  const project = args.at(-2);
  if (!state.projects.includes(project)) fail("No T3 Code project matches '" + project + "'.");
  const id = "mcp:t" + (Object.keys(state.threads).length + 1);
  state.threads[id] = { threadId: id, title: flag("--title"), status: "running", runs: 1, activeRunId: run(id, 1), latestRunId: run(id, 1), pendingRequestCount: 0, pullRequests: [], providerInstanceId: flag("--provider"), model: flag("--model"), worktreePath: null, branch: null, updatedAt: "2026-12-21T06:00:00.000Z" };
  state.messages[id] = [{ role: "user", text: stdin, runId: run(id, 1) }];
  save();
  console.log(JSON.stringify({ threadId: id, projectId: "p1", runId: run(id, 1) }));
} else if (group === "thread" && verb === "show") {
  const target = args.at(-1);
  const thread = state.threads[target];
  if (!thread) fail("Thread not found");
  console.log(JSON.stringify({ thread, messages: state.messages[target].slice(-Number(flag("--messages"))), error: thread.error ?? null }));
} else if (group === "thread" && verb === "send") {
  const target = args.at(-2);
  const thread = state.threads[target];
  thread.runs += 1;
  const runId = run(target, thread.runs);
  const queued = !!thread.activeRunId;
  if (!queued) { thread.activeRunId = runId; thread.status = "running"; }
  thread.latestRunId = runId;
  state.messages[target].push({ role: "user", text: stdin, runId });
  save();
  console.log(JSON.stringify({ threadId: target, runId, status: queued ? "queued" : "running", delivery: queued ? "queued" : "started" }));
} else fail("unknown command");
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

type FakeThread = {
  status: string;
  runs: number;
  activeRunId: string | null;
  latestRunId: string;
  pendingRequestCount: number;
  pullRequests: { url: string; number: number; state: string }[];
  worktreePath: string | null;
  link?: string;
  error?: string;
};

function setup(overrides: Partial<T3Options> = {}, engineeringModel?: () => "opus" | "astra" | null) {
  const dir = mkdtempSync(join(tmpdir(), "chitti-t3-"));
  const bin = join(dir, "t3");
  writeFileSync(join(dir, "fake.ts"), FAKE_T3);
  writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${join(dir, "fake.ts")}" "$@"\n`);
  chmodSync(bin, 0o755);
  mkdirSync(join(dir, "dev", "kriyan"), { recursive: true });
  const kriyan = realpathSync(join(dir, "dev", "kriyan"));
  const log = openEventLog(join(dir, "e.sqlite"));
  log.append({ type: "bot.created", bot: cto });
  log.append({ type: "plugin.set", plugin: "t3", on: true });
  let n = 0;
  const newId = () => `id${++n}`;
  const cards = createCards(log, newId);
  const told: { botId: string; text: string }[] = [];
  const gh = join(dir, "gh");
  writeFileSync(
    gh,
    `#!/bin/sh\necho "$@" >> "${join(dir, "gh.log")}"\ncat "${join(dir, "pr.json")}" 2>/dev/null || exit 1\n`,
  );
  chmodSync(gh, 0o755);
  const options: T3Options = {
    bin,
    gh,
    baseDir: null,
    projects: join(dir, "dev"),
    model: "auto",
    checkEveryMs: 20,
    ...overrides,
  };
  const boot = () =>
    createT3(options, {
      log,
      tell: (botId, text) => told.push({ botId, text }),
      ...(engineeringModel ? { engineeringModel } : {}),
    });
  const t3 = boot();
  const tools = Object.fromEntries(
    t3Tools({ log, gate: pluginGate(log, cards, newId), t3: () => t3 }).map((t) => [t.name, t]),
  );
  const ctx = { botId: "cto", signal: new AbortController().signal };
  const statePath = join(dir, "state.json");
  const state = () =>
    JSON.parse(readFileSync(statePath, "utf8")) as {
      projects: string[];
      failStart?: string;
      threads: Record<string, FakeThread>;
      messages: Record<string, { role: string; text: string; runId: string }[]>;
    };
  const setState = (s: unknown) => writeFileSync(statePath, JSON.stringify(s));
  const knowsKriyan = () => setState({ projects: [kriyan], threads: {}, messages: {} });
  const calls = () =>
    readFileSync(join(dir, "calls.log"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { args: string[]; stdin: string | null });
  const finish = (id: string, text: string, change: Partial<FakeThread> = {}) => {
    const s = state();
    const thread = s.threads[id]!;
    const ended = thread.activeRunId!;
    s.messages[id]!.push({ role: "assistant", text, runId: ended });
    const ordinal = Number(ended.split(":").at(-1));
    const next = ordinal < thread.runs ? ended.replace(/\d+$/, String(ordinal + 1)) : null;
    Object.assign(thread, { activeRunId: next, status: next ? "running" : "completed" }, change);
    setState(s);
  };
  const until = async (done: () => boolean) => {
    for (let i = 0; i < 300 && !done(); i++) await Bun.sleep(10);
    expect(done()).toBe(true);
  };
  const settle = () => Bun.sleep(120);
  const cardsNow = () => log.state().bots.cto!.items.filter((i) => i.kind === "card");
  const cardAfter = async (seen: number) => {
    await until(() => cardsNow().length > seen);
    return cardsNow()[seen]!;
  };
  return {
    dir,
    kriyan,
    log,
    cards,
    told,
    t3,
    boot,
    tools,
    ctx,
    state,
    setState,
    knowsKriyan,
    calls,
    finish,
    until,
    settle,
    cardsNow,
    cardAfter,
  };
}

const START = {
  project: "kriyan",
  title: "Fix the login bug",
  brief: "Fix the login bug. Done when the login test passes.",
};

test("T3 tools show up only for bots he gave T3 Code to, while it's on", async () => {
  const { log, cards, t3 } = setup();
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
  t3.close();
  log.close();
});

test("a bot hands work to T3 and the thread's result comes back to its chat once", async () => {
  const { kriyan, log, told, t3, tools, ctx, calls, finish, until, settle } = setup();
  expect(await tools.t3_start!.run({ ...START, worktree: "main" }, ctx)).toBe(
    "Started T3 thread mcp:t1 in kriyan on claude-opus-5-5. Its result will arrive in this chat as a [T3] message; there's nothing to check until then.",
  );
  expect(calls().map((c) => c.args)).toEqual([
    ["thread", "list", "--json", "--project", kriyan],
    ["project", "add", kriyan],
    [
      "thread",
      "start",
      "--json",
      "--title",
      "Fix the login bug",
      "--worktree",
      "main",
      "--provider",
      "claudeAgent",
      "--model",
      "claude-opus-5-5",
      "--option",
      "effort=high",
      kriyan,
      "-",
    ],
  ]);
  expect(calls()[2]!.stdin).toBe(START.brief);
  expect(log.state().t3Threads["mcp:t1"]).toMatchObject({
    botId: "cto",
    project: "kriyan",
    status: "running",
    runId: "run:thread:mcp:t1:ordinal:1",
  });
  expect(log.state().bots.cto!.items.filter((i) => i.kind === "note" && i.t3Thread === "mcp:t1")).toHaveLength(1);

  await settle();
  expect(told).toEqual([]);
  finish("mcp:t1", "PR #7 is up; the login test passes.", {
    pullRequests: [{ url: "https://github.com/k/kriyan/pull/7", number: 7, state: "open" }],
  });
  await until(() => told.length > 0);
  expect(told).toEqual([
    {
      botId: "cto",
      text: '[T3] T3 thread "Fix the login bug" (mcp:t1) in kriyan finished.\nPR #7 is open: https://github.com/k/kriyan/pull/7\nIts last message:\nPR #7 is up; the login test passes.',
    },
  ]);
  expect(threadCard(log.state().t3Threads["mcp:t1"]!, Date.now())).toMatchObject({
    tone: "done",
    status: "Done",
    line: "PR #7 is up; the login test passes.",
    pr: { label: "PR #7 open", url: "https://github.com/k/kriyan/pull/7" },
  });
  const checks = calls().length;
  await settle();
  expect(calls().length).toBe(checks);
  expect(told).toHaveLength(1);
  t3.close();
  log.close();
});

test("a T3 command that fails says why instead of only its exit code", async () => {
  const { log, t3, tools, ctx, state, setState, knowsKriyan } = setup();
  knowsKriyan();
  setState({ ...state(), failStart: "Provider claudeAgent is at its usage limit until 5:38 PM." });
  await expect(tools.t3_start!.run(START, ctx)).rejects.toThrow(
    "t3 thread start failed: Provider claudeAgent is at its usage limit until 5:38 PM.",
  );
  expect(log.state().t3Threads).toEqual({});
  t3.close();
  log.close();
});

test("a project that isn't a folder under ~/dev is refused before T3 runs", async () => {
  const { dir, log, t3, tools, ctx } = setup();
  await expect(tools.t3_start!.run({ ...START, project: "nope" }, ctx)).rejects.toThrow(
    /No project folder at .*\/dev\/nope\./,
  );
  await expect(tools.t3_start!.run({ ...START, project: "/etc" }, ctx)).rejects.toThrow(
    "Choose a project folder under the configured projects directory.",
  );
  expect(await Bun.file(join(dir, "calls.log")).exists()).toBe(false);
  t3.close();
  log.close();
});

test("Chitti picks the model by usage and never starts a thread when both plans are out", async () => {
  let pick: "opus" | "astra" | null = "astra";
  const { log, t3, tools, ctx, calls, knowsKriyan } = setup({}, () => pick);
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  expect(calls().at(-1)!.args).toContain("gpt-6.3-astra");
  expect(calls().at(-1)!.args).toContain("reasoningEffort=high");
  pick = null;
  const before = calls().length;
  await expect(tools.t3_start!.run(START, ctx)).rejects.toThrow(
    "Both model plans are at their limits right now. No thread was started.",
  );
  expect(calls().length).toBe(before);
  t3.close();
  log.close();
});

test("a follow-up queued behind a running turn reports when its own turn ends", async () => {
  const { log, told, t3, tools, ctx, calls, finish, until, settle, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  expect(await tools.t3_send!.run({ thread: "mcp:t1", message: "Also cover the expired token." }, ctx)).toBe(
    "Queued on mcp:t1; it runs after the current turn. The result will arrive as a [T3] message.",
  );
  expect(calls().at(-1)!.args).toEqual(["thread", "send", "--json", "mcp:t1", "-"]);
  expect(log.state().t3Threads["mcp:t1"]).toMatchObject({ status: "queued", runId: "run:thread:mcp:t1:ordinal:2" });
  await until(() => log.state().t3Threads["mcp:t1"]?.status === "queued");

  finish("mcp:t1", "The login test passes.");
  await until(() => log.state().t3Threads["mcp:t1"]?.status === "running");
  await settle();
  expect(told).toEqual([]);

  finish("mcp:t1", "Added the expired token test too.");
  await until(() => told.length > 0);
  expect(told.map((t) => t.text)).toEqual([
    '[T3] T3 thread "Fix the login bug" (mcp:t1) in kriyan finished.\nIts last message:\nAdded the expired token test too.',
  ]);
  t3.close();
  log.close();
});

test("a thread waiting on his answer tells the bot once, then reports when it finishes", async () => {
  const { log, told, t3, tools, ctx, state, setState, finish, until, settle, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  const s = state();
  s.threads["mcp:t1"]!.pendingRequestCount = 1;
  s.messages["mcp:t1"]!.push({
    role: "assistant",
    text: "Should I delete the old fixture?",
    runId: "run:thread:mcp:t1:ordinal:1",
  });
  setState(s);
  await until(() => told.length > 0);
  await settle();
  expect(told.map((t) => t.text)).toEqual([
    `[T3] T3 thread "Fix the login bug" (mcp:t1) in kriyan needs Kausthubh's answer in T3 Code.\nIts last message:\nShould I delete the old fixture?`,
  ]);
  expect(threadCard(log.state().t3Threads["mcp:t1"]!, Date.now())).toMatchObject({
    tone: "need",
    status: "Waiting on you",
    line: "Should I delete the old fixture?",
  });
  finish("mcp:t1", "Kept the fixture; the test passes.", { pendingRequestCount: 0 });
  await until(() => told.length > 1);
  expect(told[1]!.text).toEndWith("finished.\nIts last message:\nKept the fixture; the test passes.");
  t3.close();
  log.close();
});

test("a run that fails reports T3's error and the thread's last words", async () => {
  const { told, t3, log, tools, ctx, finish, until, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  finish("mcp:t1", "Starting on the login form.", { status: "failed", error: "Provider rate limit reached." });
  await until(() => told.length > 0);
  expect(told[0]!.text).toBe(
    '[T3] T3 thread "Fix the login bug" (mcp:t1) in kriyan ended without finishing (failed).\nError: Provider rate limit reached.\nIts last message:\nStarting on the login form.',
  );
  t3.close();
  log.close();
});

test("after a restart Chitti keeps waiting on threads that were still running", async () => {
  const { log, told, t3, boot, tools, ctx, finish, until, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  t3.close();
  finish("mcp:t1", "Done: the login test passes.");
  const again = boot();
  await until(() => told.length > 0);
  expect(told[0]!.text).toEndWith("finished.\nIts last message:\nDone: the login test passes.");
  again.close();
  log.close();
});

test("a bot that lost T3 Code isn't told, but its card still follows the thread", async () => {
  const { log, told, t3, tools, ctx, finish, until, settle, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  log.append({ type: "bot.updated", botId: "cto", patch: { apps: [] } });
  finish("mcp:t1", "The login test passes.");
  await until(() => log.state().t3Threads["mcp:t1"]?.status === "completed");
  await settle();
  expect(told).toEqual([]);
  t3.close();
  log.close();
});

test("only the bot that started a thread can message or merge it", async () => {
  const { log, t3, tools, ctx, knowsKriyan } = setup();
  knowsKriyan();
  log.append({ type: "bot.created", bot: { ...cto, id: "school" } });
  await tools.t3_start!.run(START, ctx);
  const school = { ...ctx, botId: "school" };
  await expect(tools.t3_send!.run({ thread: "mcp:t1", message: "Stop that." }, school)).rejects.toThrow(
    "Another bot owns this thread.",
  );
  await expect(tools.t3_send!.run({ thread: "mcp:his", message: "Hello there." }, ctx)).rejects.toThrow(
    "Chitti didn't start that thread, so bots can't message it. Ask Kausthubh.",
  );
  expect(await tools.t3_merge!.run({ thread: "mcp:t1" }, school)).toBe("That thread belongs to cto.");
  expect(await tools.t3_merge!.run({ thread: "mcp:his" }, ctx)).toBe("Chitti didn't start that thread.");
  t3.close();
  log.close();
});

test("t3_threads lists the bot's own threads from Chitti without asking T3", async () => {
  const { log, t3, tools, ctx, calls, knowsKriyan } = setup();
  knowsKriyan();
  expect(await tools.t3_threads!.run({}, ctx)).toBe("You haven't started any T3 threads.");
  await tools.t3_start!.run(START, ctx);
  t3.close();
  const before = calls().length;
  expect(await tools.t3_threads!.run({}, ctx)).toMatch(
    /^- kriyan · mcp:t1 "Fix the login bug": running, updated 20\d\d-\d\d-\d\dT[\d:.]+Z$/,
  );
  expect(calls().length).toBe(before);
  log.close();
});

test("merging asks him first, then GitHub gets only the approved commit and the thread gets the result", async () => {
  const { dir, log, t3, tools, ctx, calls, cardsNow, cardAfter, finish, until, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run({ ...START, title: "Add a dark mode toggle", worktree: "main" }, ctx);
  finish("mcp:t1", "PR #9 is up.", {
    pullRequests: [{ url: "https://github.com/k/kriyan/pull/9", number: 9, state: "open" }],
  });
  await until(() => log.state().t3Threads["mcp:t1"]?.status === "completed");
  const head = "a".repeat(40);
  writeFileSync(
    join(dir, "pr.json"),
    JSON.stringify({
      title: "Dark mode",
      headRefName: "dark-mode",
      headRefOid: head,
      baseRefName: "main",
      additions: 1,
      deletions: 0,
      changedFiles: 1,
    }),
  );

  const seen = cardsNow().length;
  const asking = tools.t3_merge!.run({ thread: "mcp:t1" }, ctx);
  const card = await cardAfter(seen);
  expect(card).toMatchObject({
    kind: "card",
    card: {
      type: "approval",
      title: "Merge PR #9 into main?",
      about: { kind: "pr", pr: { headOid: head } },
    },
  });
  expect(calls().some((c) => c.args[1] === "send")).toBe(false);
  expect(readFileSync(join(dir, "gh.log"), "utf8")).not.toContain("pr merge");
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await asking).toBe("Merged PR #9.");
  expect(readFileSync(join(dir, "gh.log"), "utf8")).toContain(
    `pr merge https://github.com/k/kriyan/pull/9 --match-head-commit ${head} --squash`,
  );
  const send = calls().find((c) => c.args[1] === "send")!;
  expect(send.args).toEqual(["thread", "send", "--json", "mcp:t1", "-"]);
  expect(send.stdin).toStartWith("Chitti merged PR #9 (https://github.com/k/kriyan/pull/9)");
  expect(log.state().t3Threads["mcp:t1"]!.status).toBe("running");
  t3.close();
  log.close();
});

test("the merge card shows the pull request from GitHub: title, branches, size and checks", async () => {
  const { dir, log, t3, tools, ctx, cardsNow, cardAfter, finish, until, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run({ ...START, title: "Add a dark mode toggle", worktree: "main" }, ctx);
  finish("mcp:t1", "PR #9 is up.", {
    pullRequests: [{ url: "https://github.com/k/kriyan/pull/9", number: 9, state: "open" }],
  });
  await until(() => log.state().t3Threads["mcp:t1"]?.status === "completed");
  writeFileSync(
    join(dir, "pr.json"),
    JSON.stringify({
      title: "Dark mode toggle in settings",
      headRefName: "dark-mode",
      baseRefName: "main",
      additions: 120,
      deletions: 8,
      changedFiles: 5,
      statusCheckRollup: [
        { __typename: "CheckRun", status: "COMPLETED", conclusion: "SUCCESS" },
        { __typename: "CheckRun", status: "COMPLETED", conclusion: "FAILURE" },
        { __typename: "CheckRun", status: "IN_PROGRESS", conclusion: null },
        { __typename: "StatusContext", state: "SUCCESS" },
      ],
    }),
  );

  const seen = cardsNow().length;
  const asking = tools.t3_merge!.run({ thread: "mcp:t1" }, ctx);
  const card = await cardAfter(seen);
  expect(card.kind === "card" && card.card).toEqual({
    type: "approval",
    execution: { digest: expect.stringMatching(/^[a-f0-9]{64}$/), expiresAt: expect.any(Number) },
    action: "merge",
    title: "Merge PR #9 into main?",
    rows: [],
    about: {
      kind: "pr",
      thread: "Add a dark mode toggle",
      pr: {
        repo: "k/kriyan",
        number: 9,
        title: "Dark mode toggle in settings",
        url: "https://github.com/k/kriyan/pull/9",
        head: "dark-mode",
        base: "main",
        additions: 120,
        deletions: 8,
        files: 5,
        checks: { passed: 2, failed: 1, pending: 1 },
      },
    },
    confirm: "Merge #9",
    decline: "Don't",
  });
  expect(readFileSync(join(dir, "gh.log"), "utf8")).toStartWith("pr view https://github.com/k/kriyan/pull/9 --json");
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "decline" } });
  expect(await asking).toBe("Kausthubh said no. Don't do it.");
  t3.close();
  log.close();
});

test("starting and messaging a thread never ask him, even with an old Ask rule saved", async () => {
  const { log, t3, tools, ctx, cardsNow, knowsKriyan } = setup();
  knowsKriyan();
  log.append({ type: "rule.set", app: "plugin.t3", group: "write", action: "ask" });
  await tools.t3_start!.run(START, ctx);
  await tools.t3_send!.run({ thread: "mcp:t1", message: "Also add a test for the expired token." }, ctx);
  expect(cardsNow()).toEqual([]);
  expect(log.state().activity.map((u) => `${u.app} ${u.tool}:${u.outcome}`)).toEqual([
    "plugin.t3 t3_start:allowed",
    "plugin.t3 t3_send:allowed",
  ]);
  t3.close();
  log.close();
});

test("a Never rule on reading stops both read tools before T3 runs", async () => {
  const { dir, log, t3, tools, ctx } = setup();
  log.append({ type: "rule.set", app: "plugin.t3", group: "read", action: "never" });
  const refusal = `Kausthubh's rules don't allow "Read threads". Tell him what you wanted to do instead.`;
  expect(await tools.t3_threads!.run({}, ctx)).toBe(refusal);
  expect(await tools.t3_thread!.run({ thread: "mcp:t1" }, ctx)).toBe(refusal);
  expect(await Bun.file(join(dir, "calls.log")).exists()).toBe(false);
  t3.close();
  log.close();
});

test("a tracked thread is one card in its bot's chat that updates in place as the thread moves", async () => {
  const { log, t3, tools, ctx, state, setState, until, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run({ ...START, title: "Fix the flaky login test", worktree: "main" }, ctx);
  const cards = () => log.state().bots.cto!.items.filter((i) => i.kind === "note" && i.t3Thread === "mcp:t1");
  expect(cards()).toHaveLength(1);
  const seen = log.state().bots.cto!.items.length;

  const s = state();
  s.threads["mcp:t1"]!.worktreePath = "/Users/dabot/.t3/worktrees/kriyan/flaky-login";
  s.threads["mcp:t1"]!.link = "https://app.t3.codes/threads/env/mcp%3At1";
  s.messages["mcp:t1"]!.push({
    role: "assistant",
    text: "Running tests, 2 of 3 pass.\nLooking at the third.",
    runId: "run:thread:mcp:t1:ordinal:1",
  });
  setState(s);
  await until(() => log.state().t3Threads["mcp:t1"]?.line === "Running tests, 2 of 3 pass.");
  expect(threadCard(log.state().t3Threads["mcp:t1"]!, Date.now())).toMatchObject({
    title: "Fix the flaky login test",
    project: "kriyan",
    tone: "busy",
    status: "Running",
    line: "Running tests, 2 of 3 pass.",
    meta: ["Last reply just now", "Opus 5.5", "worktree flaky-login"],
    link: "https://app.t3.codes/threads/env/mcp%3At1",
    canStop: true,
  });
  expect(cards()).toHaveLength(1);
  expect(log.state().bots.cto!.items.length).toBe(seen);
  t3.close();
  log.close();
});

test("Stop asks a running thread to stop once, and Reply goes to the thread as his message", async () => {
  const { log, t3, tools, ctx, calls, finish, until, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  await t3.stop("mcp:t1");
  await t3.stop("mcp:t1");
  const stops = calls().filter((c) => c.args[1] === "send");
  expect(stops).toEqual([{ args: ["thread", "send", "--json", "mcp:t1", "-"], stdin: STOP_MESSAGE }]);
  expect(threadCard(log.state().t3Threads["mcp:t1"]!, Date.now())).toMatchObject({
    status: "Stopping",
    line: "Asked to stop after this turn",
    canStop: false,
  });

  finish("mcp:t1", "Working on the fixture.");
  finish("mcp:t1", "Stopped after the fixture change.");
  await until(() => log.state().t3Threads["mcp:t1"]?.status === "completed");
  expect(log.state().t3Threads["mcp:t1"]!.stopAskedAt).toBeUndefined();

  await t3.reply("mcp:t1", "Keep the old fixture and open the PR.");
  expect(calls().findLast((c) => c.args[1] === "send")).toEqual({
    args: ["thread", "send", "--json", "mcp:t1", "-"],
    stdin: "Keep the old fixture and open the PR.",
  });
  expect(log.state().t3Threads["mcp:t1"]!.status).toBe("running");
  await expect(t3.reply("mcp:nope", "Hello there")).rejects.toThrow("Chitti isn't following that thread.");
  t3.close();
  log.close();
});

test("a thread never receives a secret, from a reply, a bot's follow-up or a new brief", async () => {
  const { log, t3, tools, ctx, calls, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  const sent = calls().length;
  const key = ["sk", "live", "51HxQabcdefghijklmnopqrstuv"].join("_");
  await expect(t3.reply("mcp:t1", `Use ${key}`)).rejects.toThrow("T3 threads never get secrets");
  await expect(tools.t3_send!.run({ thread: "mcp:t1", message: `The key is ${key}` }, ctx)).rejects.toThrow(
    "T3 threads never get secrets",
  );
  await expect(tools.t3_start!.run({ ...START, brief: `Deploy with ${key}` }, ctx)).rejects.toThrow(
    "T3 threads never get secrets",
  );
  expect(calls().filter((c) => c.args[1] !== "show").length).toBe(
    calls()
      .slice(0, sent)
      .filter((c) => c.args[1] !== "show").length,
  );
  expect(calls().some((c) => c.stdin?.includes(key))).toBe(false);
  t3.close();
  log.close();
});

test("the engineer skill comes with the T3 plugin and tells the bot results arrive by themselves", () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-t3-skill-"));
  const folder = ensureBotFolder(dir, cto);
  expect(botSkillNames(folder)).toContain("engineer");
  expect(botSkillNames(ensureBotFolder(dir, { ...cto, id: "school", apps: [] }))).not.toContain("engineer");
  const skill = readFileSync(join(folder, ".agents", "skills", "engineer", "SKILL.md"), "utf8");
  expect(skill).toContain("t3_start");
  expect(skill).toContain("[T3]");
});
