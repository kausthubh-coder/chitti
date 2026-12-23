import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, CardAnswer, CodingAccess } from "@chitti/core/protocol";
import { threadCard, threadStage } from "@chitti/core/t3Card.logic";
import { appRule, saved } from "@chitti/core/testRules";
import { testPermissions } from "../approvals/testPermissions.ts";
import { botSkillNames, ensureBotFolder } from "../bots/folders.ts";
import { elsewhereSince } from "../bots/session.logic.ts";
import { hisAnswer, runsApprovedCalls } from "../cards/approvedCalls.fixture.ts";
import { createCards } from "../cards/cards.ts";
import { closeCard } from "../cards/ledger.ts";
import { type EventLog, openEventLog } from "../events/eventLog.ts";
import { pluginGate } from "../plugins/plugins.ts";
import { createToolGateway } from "../tools/gateway.ts";
import { createT3, type T3Options } from "./t3.ts";
import { fakeT3Api } from "./t3Api.fixture.ts";
import { t3Routes } from "./t3Routes.ts";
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
if (group === "auth") {
  console.log("fake-token");
  process.exit(0);
}
if (group === "project" && verb === "add") {
  state.projects.push(args.at(-1));
  save();
  console.log("Added project p1");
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
} else if (group === "thread" && verb === "configure") {
  Object.assign(state.threads[args.at(-1)], { model: flag("--model") });
  save();
  console.log("{}");
} else fail("unknown command");
`;

const cto: Bot = {
  id: "cto",
  color: "teal",
  blob: 0,
  job: "",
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

const servers: (() => void)[] = [];
afterAll(() => {
  for (const stop of servers) stop();
});

function setup(overrides: Partial<T3Options> = {}, codingModel?: () => "opus" | "astra" | null) {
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
  const api = fakeT3Api(dir);
  servers.push(api.stop);
  const options: T3Options = {
    bin,
    gh,
    baseDir: null,
    dataDir: dir,
    projects: join(dir, "dev"),
    model: "auto",
    checkEveryMs: 20,
    ...overrides,
  };
  const boot = () =>
    createT3(options, {
      log,
      tell: (botId, text) => told.push({ botId, text }),
      ...(codingModel ? { codingModel } : {}),
    });
  const t3 = boot();
  const made = t3Tools({ log, gate: pluginGate(log, cards, testPermissions(log), newId), t3: () => t3 });
  const approved = runsApprovedCalls(log, cards, made);
  servers.push(approved.close);
  const tools = Object.fromEntries(
    made.map((tool) => {
      const run: typeof tool.run = async (input, ctx) => {
        const reply = await tool.run(input, { ...ctx, call: { tool: tool.name, input } });
        return typeof reply === "string" ? (await hisAnswer(log, reply)).text : reply;
      };
      return [tool.name, { ...tool, run }];
    }),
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
    api,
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
    t3Tools({ log, gate: pluginGate(log, cards, testPermissions(log), () => "x"), t3: () => null }),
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
  const { api, kriyan, log, told, t3, tools, ctx, calls, finish, until, settle } = setup();
  expect(await tools.t3_start!.run({ ...START, worktree: "main" }, ctx)).toBe(
    "Started T3 thread mcp:t1 in kriyan on claude-opus-5-5. Its result will arrive in this chat as a [T3] message; there's nothing to check until then.",
  );
  expect(calls().map((c) => c.args.slice(0, 3))).toEqual([
    ["auth", "session", "issue"],
    ["project", "add", kriyan],
  ]);
  expect(api.launches()).toMatchObject([
    {
      projectId: `project:${kriyan}`,
      title: "Fix the login bug",
      modelSelection: {
        instanceId: "claudeAgent",
        model: "claude-opus-5-5",
        options: [{ id: "effort", value: "high" }],
      },
      runtimeMode: "full-access",
      interactionMode: "default",
      workspaceStrategy: { type: "worktree", baseRef: "main" },
      initialMessage: { text: START.brief },
    },
  ]);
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
    "T3 Code didn't start the thread: Provider claudeAgent is at its usage limit until 5:38 PM.",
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
  const { api, log, t3, tools, ctx, calls, knowsKriyan } = setup({}, () => pick);
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  expect(api.launches()[0]!.modelSelection).toEqual({
    instanceId: "codex",
    model: "gpt-6.3-astra",
    options: [{ id: "reasoningEffort", value: "high" }],
  });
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
  expect(calls().findLast((c) => c.args[1] === "send")!.args).toEqual(["thread", "send", "--json", "mcp:t1", "-"]);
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
  expect(await asking).toBe(
    `Kausthubh said no to "Merge PR #9 into main?". Don't do it; tell him briefly what you'll do instead.`,
  );
  t3.close();
  log.close();
});

test("starting and messaging a thread never ask him, even with an old Ask rule saved", async () => {
  const { log, t3, tools, ctx, cardsNow, knowsKriyan } = setup();
  knowsKriyan();
  log.append(saved(appRule("plugin.t3", "edit", "asks")));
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
  log.append(saved(appRule("plugin.t3", "read", "never")));
  const refusal = `Kausthubh has a rule: "No bot can read threads". Don't do it. Tell him what you wanted to do instead.`;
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
    ago: "Last reply just now",
    link: "https://app.t3.codes/threads/env/mcp%3At1",
    canStop: true,
  });
  expect(cards()).toHaveLength(1);
  expect(log.state().bots.cto!.items.length).toBe(seen);
  t3.close();
  log.close();
});

test("Stop interrupts a running thread once and drops what was queued, and Reply goes to the thread as his message", async () => {
  const { api, log, told, t3, tools, ctx, calls, until, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  await tools.t3_send!.run({ thread: "mcp:t1", message: "Also cover the expired token." }, ctx);
  await Promise.all([t3.stop("mcp:t1"), t3.stop("mcp:t1")]);
  expect(api.commands()).toMatchObject([
    { type: "queued-run.cancel", threadId: "mcp:t1", runId: "run:thread:mcp:t1:ordinal:2" },
    { type: "thread.stop", threadId: "mcp:t1" },
  ]);
  await until(() => log.state().t3Threads["mcp:t1"]?.status === "interrupted");
  expect(threadCard(log.state().t3Threads["mcp:t1"]!, Date.now())).toMatchObject({
    status: "Stopped",
    canStop: false,
    next: { action: "continue", label: "Continue" },
  });
  expect(log.state().t3Threads["mcp:t1"]!.stopAskedAt).toBeUndefined();
  expect(told[0]!.text).toContain("ended without finishing (interrupted)");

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

const answerCard = (log: EventLog, id: string, answer: CardAnswer) =>
  closeCard(log, id, { status: "answered", why: "answer", by: "you", via: "web", answer });
const CODING: CodingAccess = { projects: ["kriyan"], mode: "auto-accept-edits", unasked: false };
const QUESTION = {
  items: [
    {
      id: "ask-1",
      type: "user_input_request",
      runId: "run:thread:mcp:t1:ordinal:1",
      requestId: "request-1",
      questions: [
        {
          id: "Which colour?",
          question: "Which colour?",
          options: [
            { label: "Red", description: "Warm" },
            { label: "Blue", description: "Cool" },
          ],
        },
      ],
    },
  ],
  requests: [{ id: "request-1", status: "pending" }],
};

test("a bot that must ask starts nothing until he approves the card, then runs in the mode he chose", async () => {
  const { api, log, t3, tools, ctx, cardsNow, cardAfter, knowsKriyan } = setup();
  knowsKriyan();
  log.append({ type: "bot.updated", botId: "cto", patch: { coding: CODING } });
  const refused = tools.t3_start!.run({ ...START, worktree: "main" }, ctx);
  const first = await cardAfter(0);
  expect(first.card).toMatchObject({
    type: "approval",
    title: "Start coding work in kriyan?",
    rows: [
      ["Work", "Fix the login bug"],
      ["Permissions", "Auto-accept edits"],
      ["Where", "New worktree from main"],
    ],
    preview: START.brief,
    confirm: "Start",
  });
  answerCard(log, first.id, { type: "decline" });
  expect(await refused).toBe(
    `Kausthubh said no to "Start coding work in kriyan?". Don't do it; tell him briefly what you'll do instead.`,
  );
  expect(api.launches()).toEqual([]);

  const approved = tools.t3_start!.run(START, ctx);
  const second = await cardAfter(1);
  answerCard(log, second.id, { type: "approve" });
  expect(await approved).toStartWith("Started T3 thread mcp:t1 in kriyan");
  expect(api.launches()).toMatchObject([{ runtimeMode: "auto-accept-edits" }]);
  expect(cardsNow()).toHaveLength(2);
  t3.close();
  log.close();
});

test("a bot can't start or steer work in a project he didn't allow, and he sees no card for it", async () => {
  const { dir, api, log, t3, tools, ctx, cardsNow, knowsKriyan } = setup();
  knowsKriyan();
  mkdirSync(join(dir, "dev", "bank"));
  await tools.t3_start!.run(START, ctx);
  log.append({ type: "bot.updated", botId: "cto", patch: { coding: { ...CODING, projects: ["krida"] } } });
  await expect(tools.t3_start!.run({ ...START, project: "bank" }, ctx)).rejects.toThrow(
    "cto isn't allowed to do coding work in bank.",
  );
  await expect(tools.t3_send!.run({ thread: "mcp:t1", message: "One more thing." }, ctx)).rejects.toThrow(
    "You aren't allowed to do coding work in kriyan anymore.",
  );
  expect(cardsNow()).toEqual([]);
  expect(api.launches()).toHaveLength(1);
  t3.close();
  log.close();
});

test("a bot can't read a thread it didn't start", async () => {
  const { log, t3, tools, ctx, calls, knowsKriyan } = setup();
  knowsKriyan();
  log.append({ type: "bot.created", bot: { ...cto, id: "school" } });
  await tools.t3_start!.run(START, ctx);
  t3.close();
  const before = calls().length;
  expect(await tools.t3_thread!.run({ thread: "mcp:t1" }, { ...ctx, botId: "school" })).toBe(
    "Another bot owns this thread.",
  );
  expect(await tools.t3_thread!.run({ thread: "mcp:his" }, ctx)).toBe("Chitti didn't start that thread.");
  expect(calls().length).toBe(before);
  log.close();
});

test("he answers a thread's question from Chitti, once, and the bot learns what he said", async () => {
  const { api, log, told, t3, tools, ctx, state, setState, until, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  Object.assign(api.details("mcp:t1"), structuredClone(QUESTION));
  const s = state();
  s.threads["mcp:t1"]!.pendingRequestCount = 1;
  setState(s);
  await until(() => log.state().t3Threads["mcp:t1"]?.ask !== undefined);
  expect(threadCard(log.state().t3Threads["mcp:t1"]!, Date.now())).toMatchObject({
    stage: "question",
    status: "Question for you",
    line: "Which colour?",
  });
  expect(log.state().t3Threads["mcp:t1"]!.ask).toEqual({
    id: "request-1",
    kind: "question",
    text: "Which colour?",
    question: "Which colour?",
    options: ["Red", "Blue"],
  });
  expect(told.map((t) => t.text)).toEqual([
    `[T3] T3 thread "Fix the login bug" (mcp:t1) in kriyan needs Kausthubh's answer. He can answer on its card in this chat. It asks:\nWhich colour?\n- Red\n- Blue`,
  ]);

  await expect(t3.answer("mcp:t1", { ask: "request-1", answers: {} })).rejects.toThrow("Answer every question first.");
  await t3.answer("mcp:t1", { ask: "request-1", answers: { "Which colour?": "Blue" } });
  expect(api.commands()).toMatchObject([
    {
      type: "runtime-request.respond",
      threadId: "mcp:t1",
      requestId: "request-1",
      answers: { "Which colour?": "Blue" },
    },
  ]);
  const after = log.state().t3Threads["mcp:t1"]!;
  expect(after.ask).toBeUndefined();
  expect(after.waiting).toBe(false);
  await expect(t3.answer("mcp:t1", { ask: "request-1", answers: { "Which colour?": "Red" } })).rejects.toThrow(
    "That was already answered, or the thread moved on.",
  );
  const lastTurn = (at: number) => ({
    session: "s",
    botId: "cto",
    thread: "manager",
    standing: "",
    role: "",
    seq: 0,
    at,
  });
  expect(elsewhereSince(log.state(), "cto", lastTurn(after.heSaid![0]!.at - 1), false)).toBe(
    `\n\nKausthubh dealt with your T3 threads himself. Don't repeat or contradict this:\n- "Fix the login bug" (mcp:t1): He answered "Which colour?" with "Blue"`,
  );
  expect(elsewhereSince(log.state(), "cto", lastTurn(Date.now() + 1), false)).toBe("");
  t3.close();
  log.close();
});

test("he refuses what a thread wants to do, and the thread gets exactly that decision", async () => {
  const { api, log, t3, tools, ctx, state, setState, until, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  Object.assign(api.details("mcp:t1"), {
    items: [
      {
        id: "ok-1",
        type: "approval_request",
        requestId: "request-2",
        requestKind: "command",
        prompt: "STRIPE_KEY=abc123 bun run deploy",
      },
    ],
    requests: [{ id: "request-2", status: "pending" }],
  });
  const s = state();
  s.threads["mcp:t1"]!.pendingRequestCount = 1;
  setState(s);
  await until(() => log.state().t3Threads["mcp:t1"]?.ask?.kind === "approval");
  expect(log.state().t3Threads["mcp:t1"]!.ask!.text).toBe("Run a command: STRIPE_KEY=[hidden] bun run deploy");
  await t3.answer("mcp:t1", { ask: "request-2", decision: "decline" });
  expect(api.commands()).toMatchObject([
    { type: "runtime-request.respond", requestId: "request-2", decision: "decline" },
  ]);
  expect(log.state().t3Threads["mcp:t1"]!.heSaid!.at(-1)!.text).toBe(
    "He refused this: Run a command: STRIPE_KEY=[hidden] bun run deploy",
  );
  t3.close();
  log.close();
});

test("a finished thread's card moves from changes to checks to ready to merge as GitHub reports", async () => {
  const { dir, api, log, t3, tools, ctx, finish, until, knowsKriyan } = setup({ checkPullRequestEveryMs: 20 });
  knowsKriyan();
  const pr = (statusCheckRollup: object[], more: object = {}) =>
    writeFileSync(
      join(dir, "pr.json"),
      JSON.stringify({
        title: "Fix login",
        headRefName: "fix",
        headRefOid: "a".repeat(40),
        baseRefName: "main",
        additions: 2,
        deletions: 1,
        changedFiles: 1,
        state: "OPEN",
        statusCheckRollup,
        ...more,
      }),
    );
  const check = (conclusion: string) => ({ status: "COMPLETED", conclusion });
  const stage = () => threadStage(log.state().t3Threads["mcp:t1"]!);
  await tools.t3_start!.run(START, ctx);
  api.details("mcp:t1").diff =
    "diff --git a/login.ts b/login.ts\nindex 1..2 100644\n--- a/login.ts\n+++ b/login.ts\n@@ -1,2 +1,3 @@\n-old\n+new\n+newer\n";
  pr([check("SUCCESS"), { status: "IN_PROGRESS" }]);
  finish("mcp:t1", "PR #9 is up.", {
    pullRequests: [{ url: "https://github.com/k/kriyan/pull/9", number: 9, state: "open" }],
  });
  await until(() => stage() === "checking");
  expect(threadCard(log.state().t3Threads["mcp:t1"]!, Date.now())).toMatchObject({
    changes: { files: "1 file", additions: 2, deletions: 1 },
    checks: { label: "1 of 2 checks passed", tone: "busy" },
  });
  pr([check("SUCCESS"), check("FAILURE")]);
  await until(() => stage() === "failing");
  pr([check("SUCCESS"), check("SUCCESS")], { mergeable: "CONFLICTING" });
  await until(() => stage() === "conflicts");
  pr([check("SUCCESS"), check("SUCCESS")]);
  await until(() => stage() === "ready");
  pr([check("SUCCESS")], { state: "MERGED" });
  await until(() => stage() === "merged");
  t3.close();
  log.close();
});

test("the thread view shows who said what, steps, answers, files and the plan, without secrets or full paths", async () => {
  const { api, log, t3, tools, ctx, state, setState, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  await t3.reply("mcp:t1", "Keep the old fixture.");
  const s = state();
  setState(s);
  const run = (n: number) => `run:thread:mcp:t1:ordinal:${n}`;
  const at = (second: number) => ({ startedAt: `2026-12-21T06:00:0${second}.000Z` });
  Object.assign(api.details("mcp:t1"), {
    diff: "diff --git a/.env b/.env\nnew file mode 100644\n--- /dev/null\n+++ b/.env\n@@ -0,0 +1 @@\n+PASSWORD=hunter2\n",
    requests: [{ id: "r", status: "resolved", answers: { q: "Red" } }],
    items: [
      { id: "1", type: "user_message", runId: run(1), creationSource: "web", text: START.brief, ...at(1) },
      {
        id: "2",
        type: "dynamic_tool",
        toolName: "Read",
        input: { file_path: "/Users/x/dev/kriyan/login.ts" },
        ...at(2),
      },
      { id: "3", type: "command_execution", input: "API_TOKEN=abc123xyz bun test", exitCode: 1, ...at(3) },
      { id: "4", type: "file_change", fileName: "/Users/x/dev/kriyan/login.ts", operation: "edit", ...at(4) },
      {
        id: "5",
        type: "user_input_request",
        requestId: "r",
        questions: [{ id: "q", question: "Which colour?", options: [] }],
        ...at(5),
      },
      { id: "6", type: "user_message", messageId: "async-answer:r", text: "Which colour?\nRed", ...at(5) },
      { id: "7", type: "user_message", runId: run(2), creationSource: "mcp", text: "Keep the old fixture.", ...at(6) },
      { id: "8", type: "assistant_message", runId: run(2), text: "Set DB_URL=postgres://a:secret1@db/x", ...at(7) },
      { id: "9", type: "todo_list", steps: [{ text: "Write the test", status: "completed" }], ...at(7) },
    ],
  });
  const detail = await t3.detail("mcp:t1");
  expect(
    detail.items.map((i) =>
      i.kind === "message"
        ? `${i.who}: ${i.text}`
        : i.kind === "steps"
          ? i.steps.map((step) => `${step.kind} ${step.title}${step.failed ? " (failed)" : ""}`)
          : i.kind === "answered"
            ? `${i.asked} ${i.answer}`
            : i.kind,
    ),
  ).toEqual([
    `bot: ${START.brief}`,
    ["tool Read login.ts", "command API_TOKEN=[hidden] bun test (failed)", "edit Edited login.ts"],
    "Which colour? Red",
    "you: Keep the old fixture.",
    "agent: [private line hidden]",
  ]);
  expect(detail.todo).toEqual([{ text: "Write the test", status: "completed" }]);
  expect(detail.files).toEqual([{ path: ".env", change: "added", additions: 1, deletions: 0 }]);
  expect(await t3.diff("mcp:t1", ".env")).toEqual(["Chitti doesn't show this file because it can hold secrets."]);
  expect(JSON.stringify(detail)).not.toMatch(/hunter2|abc123xyz|secret1|\/Users\/x/);
  t3.close();
  log.close();
});

test("he approves a plan or changes the model, and T3 gets exactly that", async () => {
  const { api, log, t3, tools, ctx, calls, finish, until, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run({ ...START, plan: true }, ctx);
  expect(api.launches()).toMatchObject([{ interactionMode: "plan" }]);
  await expect(t3.build("mcp:t1")).rejects.toThrow("The thread is already working.");
  api.details("mcp:t1").items = [
    { id: "p", type: "proposed_plan", runId: "run:thread:mcp:t1:ordinal:1", markdown: "1. Fix it" },
  ];
  finish("mcp:t1", "Here is my plan.");
  await until(() => log.state().t3Threads["mcp:t1"]?.planReady === true);
  expect(threadCard(log.state().t3Threads["mcp:t1"]!, Date.now())).toMatchObject({
    status: "Plan ready",
    next: { action: "build", label: "Start building" },
  });
  await expect(t3.configure("mcp:t1", { model: "gpt-9" })).rejects.toThrow("T3 Code doesn't offer that");
  await t3.configure("mcp:t1", { model: "claude-sonnet-5-5", effort: "low" });
  expect(calls().findLast((c) => c.args[1] === "configure")!.args).toEqual([
    "thread",
    "configure",
    "--json",
    "--provider",
    "claudeAgent",
    "--model",
    "claude-sonnet-5-5",
    "--option",
    "effort=low",
    "mcp:t1",
  ]);
  await t3.build("mcp:t1");
  expect(api.commands()).toMatchObject([{ type: "thread.interaction-mode.set", interactionMode: "default" }]);
  expect(calls().findLast((c) => c.args[1] === "send")!.stdin).toBe("The plan is approved. Build it.");
  expect(log.state().t3Threads["mcp:t1"]!.planReady).toBeUndefined();
  t3.close();
  log.close();
});

test("Merge from the card opens one approval, and saying no merges nothing", async () => {
  const { dir, log, told, cards, t3, tools, ctx, cardsNow, finish, until, settle, knowsKriyan } = setup();
  knowsKriyan();
  await tools.t3_start!.run(START, ctx);
  const routes = t3Routes({
    log,
    gate: pluginGate(log, cards, testPermissions(log), () => crypto.randomUUID()),
    t3,
  });
  const post = async (path: string, body: object = {}) => {
    const response = await routes(
      new Request(`http://127.0.0.1${path}`, { method: "POST", body: JSON.stringify(body) }),
      path,
    );
    return { status: response.status, ...((await response.json()) as { ok: boolean; error?: string }) };
  };
  const merge = "/api/t3/threads/mcp%3At1/merge";
  expect(await post(merge)).toEqual({ status: 409, ok: false, error: "That thread has no open pull request." });
  const facts = (conclusion: string) =>
    writeFileSync(
      join(dir, "pr.json"),
      JSON.stringify({
        title: "Fix login",
        headRefName: "fix",
        headRefOid: "a".repeat(40),
        baseRefName: "main",
        additions: 2,
        deletions: 1,
        changedFiles: 1,
        state: "OPEN",
        statusCheckRollup: [{ status: "COMPLETED", conclusion }],
      }),
    );
  facts("FAILURE");
  finish("mcp:t1", "PR #9 is up.", {
    pullRequests: [{ url: "https://github.com/k/kriyan/pull/9", number: 9, state: "open" }],
  });
  await until(() => log.state().t3Threads["mcp:t1"]?.checks !== undefined);
  expect(await post(merge)).toEqual({ status: 409, ok: false, error: "The pull request's checks aren't green yet." });
  expect(cardsNow()).toEqual([]);
  facts("SUCCESS");
  const before = told.length;
  expect(await post(merge)).toEqual({ status: 200, ok: true });
  expect(await post(merge)).toEqual({ status: 200, ok: true });
  expect(cardsNow()).toHaveLength(1);
  expect(cardsNow()[0]!.card).toMatchObject({ type: "approval", action: "merge", confirm: "Merge #9" });
  answerCard(log, cardsNow()[0]!.id, { type: "decline" });
  await settle();
  expect(readFileSync(join(dir, "gh.log"), "utf8")).not.toContain("pr merge");
  expect(told).toHaveLength(before);
  expect(await post("/api/t3/threads/mcp%3At1/reply", { text: " " })).toEqual({
    status: 400,
    ok: false,
    error: "Write a reply first.",
  });
  t3.close();
  log.close();
});
