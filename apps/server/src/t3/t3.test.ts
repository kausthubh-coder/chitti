import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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
import { createT3, STOP_MESSAGE } from "./t3.ts";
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
const out = (value) => { if (verb === "start" || verb === "send") writeFileSync(statePath, JSON.stringify(state)); console.log(JSON.stringify(value)); };
const [group, verb] = args;
const target = args.slice(2).find((a) => !a.startsWith("-"));
if (group === "thread" && verb === "start") {
  const id = "mcp:t" + (Object.keys(state.threads).length + 1);
  state.threads[id] = { threadId: id, project: args.at(-2), title: stdin.split("\\n")[0], status: "running", pendingRequestCount: 0, pullRequests: [], linkedPullRequest: null, providerInstanceId: "claudeAgent", model: "claude-opus-5-5", worktreePath: null, branch: null, updatedAt: "2026-10-28T06:00:00.000Z" };
  state.messages[id] = [{ role: "user", text: stdin }];
  out({ threadId: id, projectId: "p1", runId: "r1" });
} else if (group === "thread" && verb === "show") {
  const thread = state.threads[target];
  if (state.failShow === target) { console.log(JSON.stringify({thread, messages: []})); process.exit(1); }
  if (!thread) { console.error("Thread not found"); process.exit(1); }
  out({ thread, messages: state.messages[target].slice(-Number(args[args.indexOf("--messages") + 1] || 3)) });
} else if (group === "thread" && verb === "send") {
  state.threads[target].status = "running";
  state.messages[target].push({ role: "user", text: stdin });
  out({ threadId: target, runId: "r2", delivery: state.delivery });
} else if (group === "thread" && verb === "list") {
  out(Object.values(state.threads).filter((t) => t.project === args[args.indexOf("--project") + 1]));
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
  const gh = join(dir, "gh");
  writeFileSync(
    gh,
    `#!/bin/sh\necho "$@" >> "${join(dir, "gh.log")}"\ncat "${join(dir, "pr.json")}" 2>/dev/null || exit 1\n`,
  );
  chmodSync(gh, 0o755);
  const t3 = createT3(
    { bin, gh, baseDir: null, projects: join(dir, "dev"), model: "claudeAgent/claude-opus-5-5" },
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
  const cardsNow = () => log.state().bots.cto!.items.filter((i) => i.kind === "card");
  const cardAfter = async (seen: number) => {
    for (let i = 0; i < 200 && cardsNow().length <= seen; i++) await Bun.sleep(10);
    const card = cardsNow()[seen];
    if (!card) throw new Error("no card showed up");
    return card;
  };
  return { dir, log, cards, told, t3, tools, ctx, state, setState, calls, cardsNow, cardAfter };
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

test("merging asks him first, then GitHub gets only the approved commit and the thread gets the result", async () => {
  const { dir, log, tools, ctx, state, setState, calls, cardsNow, cardAfter } = setup();
  await tools.t3_start!.run({ project: "kriyan", task: "Add a dark mode toggle", worktree: "main" }, ctx);
  const s = state();
  s.threads["mcp:t1"].status = "completed";
  s.threads["mcp:t1"].pullRequests = [{ url: "https://github.com/k/kriyan/pull/9", number: 9, state: "open" }];
  setState(s);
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
  closeCard(log, card!.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  expect(await asking).toBe("Merged PR #9.");
  expect(readFileSync(join(dir, "gh.log"), "utf8")).toContain(
    `pr merge https://github.com/k/kriyan/pull/9 --match-head-commit ${head} --squash`,
  );
  const send = calls().find((c) => c.args[1] === "send")!;
  expect(send.args).toEqual(["thread", "send", "--json", "mcp:t1", "-"]);
  expect(send.stdin).toStartWith("Chitti merged PR #9 (https://github.com/k/kriyan/pull/9)");
  expect(log.state().t3Threads["mcp:t1"]!.status).toBe("running");
  log.close();
});

test("the merge card shows the pull request from GitHub: title, branches, size and checks", async () => {
  const { dir, tools, ctx, state, setState, log, cardsNow, cardAfter } = setup();
  await tools.t3_start!.run({ project: "kriyan", task: "Add a dark mode toggle", worktree: "main" }, ctx);
  const s = state();
  s.threads["mcp:t1"].status = "completed";
  s.threads["mcp:t1"].pullRequests = [{ url: "https://github.com/k/kriyan/pull/9", number: 9, state: "open" }];
  setState(s);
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
  log.close();
});

test("starting and messaging a thread never ask him, even with an old Ask rule saved", async () => {
  const { log, tools, ctx, cardsNow, calls } = setup();
  log.append({ type: "rule.set", app: "plugin.t3", group: "write", action: "ask" });
  expect(
    await tools.t3_start!.run({ project: "kriyan", task: "Fix the login bug in the app", worktree: "main" }, ctx),
  ).toBe("Started thread mcp:t1 in kriyan. You'll get a [T3] message when it finishes, needs him, or opens a PR.");
  expect(await tools.t3_send!.run({ thread: "mcp:t1", message: "Also add a test for the expired token." }, ctx)).toBe(
    "Sent to mcp:t1. You'll get a [T3] message when it finishes its turn.",
  );
  expect(cardsNow()).toEqual([]);
  expect(calls().map((c) => c.args.slice(0, 2))).toEqual([
    ["thread", "start"],
    ["thread", "send"],
    ["thread", "show"],
  ]);
  expect(log.state().activity.map((u) => `${u.app} ${u.tool}:${u.outcome}`)).toEqual([
    "plugin.t3 t3_start:allowed",
    "plugin.t3 t3_send:allowed",
  ]);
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

test("queued and starting threads stay tracked until the real result, even with several threads in one project", async () => {
  const { tools, ctx, told, log, state, setState, t3 } = setup();
  for (const part of ["server", "browser", "android"]) {
    expect(
      await tools.t3_start!.run({ project: "kriyan", task: `Check the ${part} changes`, worktree: "main" }, ctx),
    ).toStartWith("Started thread");
  }
  const s = state();
  for (const status of ["preparing", "queued", "starting", "running", "completed"]) {
    s.threads["mcp:t1"].status = status;
    if (status === "completed") s.messages["mcp:t1"].push({ role: "assistant", text: "The server passed." });
    setState(s);
    await t3.poll();
    if (status !== "completed") expect(told).toEqual([]);
  }
  await t3.poll();
  expect(told).toEqual([
    {
      botId: "cto",
      text: '[T3] T3 thread "Check the server changes" (mcp:t1) in kriyan finished its turn: completed.\nIts last message:\nThe server passed.',
    },
  ]);
  log.close();
});

test("a bot that lost the T3 plugin gets no more thread messages or background reads", async () => {
  const { tools, ctx, told, log, state, setState, t3, calls } = setup();
  await tools.t3_start!.run({ project: "kriyan", task: "Check the project" }, ctx);
  const s = state();
  s.threads["mcp:t1"].status = "completed";
  s.messages["mcp:t1"].push({ role: "assistant", text: "Private project update" });
  setState(s);
  log.append({ type: "bot.updated", botId: "cto", patch: { apps: [] } });
  await t3.poll();
  expect(told).toEqual([]);
  expect(calls()).toHaveLength(1);
  log.close();
});

test("revoking a plugin while a card is open prevents dispatch after approval", async () => {
  const { tools, ctx, log, cardAfter, dir } = setup();
  log.append({ type: "rule.set", app: "plugin.t3", group: "read", action: "ask" });
  const reading = tools.t3_threads!.run({ project: "kriyan" }, ctx);
  const card = await cardAfter(0);
  log.append({ type: "plugin.set", plugin: "t3", on: false });
  closeCard(log, card.id, { status: "answered", why: "answer", by: "you", via: "web", answer: { type: "approve" } });
  await expect(reading).rejects.toThrow("The details changed after approval.");
  expect(await Bun.file(join(dir, "calls.log")).exists()).toBe(false);
  log.close();
});

test("automatic engineering starts Astra with high reasoning and never attaches work to a replacement bot", async () => {
  const { dir, log, calls } = setup();
  const t3 = createT3(
    { bin: join(dir, "t3"), gh: join(dir, "gh"), baseDir: null, projects: join(dir, "dev"), model: "auto" },
    { log, tell: () => {}, engineeringModel: () => "astra" },
  );
  const start = t3.start("cto", { project: "kriyan", task: "Read the README" });
  log.append({ type: "bot.deleted", botId: "cto" });
  log.append({ type: "bot.created", bot: cto });
  await start;
  expect(calls()[0]?.args).toEqual([
    "thread",
    "start",
    "--json",
    "--provider",
    "codex",
    "--model",
    "gpt-6.3-astra",
    "--option",
    "reasoningEffort=high",
    join(dir, "dev", "kriyan"),
    "-",
  ]);
  expect(log.state().t3Threads).toEqual({});
  log.close();
});

test("T3 withholds results if the bot loses read access during the command", async () => {
  const { tools, ctx, log } = setup();
  const reading = tools.t3_threads!.run({ project: "kriyan" }, ctx);
  log.append({ type: "rule.set", app: "plugin.t3", group: "read", action: "never" });
  await expect(reading).rejects.toThrow("Access changed during the read. The result was withheld.");
  log.close();
});

test("another bot cannot steer or merge a tracked project and project paths cannot escape the workspace", async () => {
  const { tools, ctx, log, calls } = setup();
  log.append({ type: "bot.created", bot: { ...cto, id: "engineer" } });
  await tools.t3_start!.run({ project: "kriyan", task: "Check the project" }, ctx);
  const other = { ...ctx, botId: "engineer" };
  expect(await tools.t3_send!.run({ thread: "mcp:t1", message: "Continue" }, other)).toContain("belongs to cto");
  expect(await tools.t3_merge!.run({ thread: "mcp:t1" }, other)).toContain("belongs to cto");
  await expect(tools.t3_start!.run({ project: "..", task: "Check the parent directory" }, ctx)).rejects.toThrow(
    "under the configured projects directory",
  );
  expect(calls()).toHaveLength(1);
  log.close();
});

test("the extra voice checks follow only a bot currently on the line", async () => {
  const { log, t3, tools, ctx, calls } = setup();
  await tools.t3_start!.run({ project: "kriyan", task: "Check the build", worktree: "main" }, ctx);
  const before = calls().length;
  await t3.poll(Date.now());
  expect(calls()).toHaveLength(before);
  const call = { botId: "cto", callId: "live-1" };
  log.append({ type: "call.started", ...call, from: "you", reason: null });
  log.append({ type: "call.answered", ...call });
  await t3.poll(Date.now());
  expect(calls()).toHaveLength(before + 1);
  log.append({ type: "call.ended", ...call, status: "ended" });
  await t3.poll(Date.now());
  expect(calls()).toHaveLength(before + 1);
  await t3.poll(Date.now() + 61_000);
  expect(calls()).toHaveLength(before + 2);
  log.close();
});

test("a voice status check reads each owned job live, isolates stale reads and leaves notifications for the watcher", async () => {
  const { tools, ctx, log, dir, state, setState, t3, told, calls } = setup();
  mkdirSync(join(dir, "dev", "atlas"));
  await tools.t3_start!.run({ project: "kriyan", task: "Check the build" }, ctx);
  await tools.t3_start!.run({ project: "atlas", task: "Check the build" }, ctx);
  await tools.t3_start!.run({ project: "atlas", task: "Run integration tests" }, ctx);
  log.append({ type: "bot.created", bot: { ...cto, id: "other" } });
  await tools.t3_start!.run({ project: "atlas", task: "Unrelated job" }, { ...ctx, botId: "other" });
  const s = state();
  s.threads["mcp:t1"].title = "Fix lint";
  s.threads["mcp:t1"].branch = "lint";
  s.threads["mcp:t1"].updatedAt = "2026-12-12T18:20:00Z";
  s.messages["mcp:t1"].push({ role: "assistant", text: "Lint passed. Checking types." });
  s.threads["mcp:t2"].pendingRequestCount = 1;
  s.messages["mcp:t2"].push({ role: "assistant", text: "Which release branch?" });
  delete s.threads["mcp:t3"];
  setState(s);
  const report = await tools.t3_threads!.run({}, ctx);
  expect(report).toContain("kriyan");
  expect(report).toContain('mcp:t1 "Fix lint": running');
  expect(report).toContain("2026-12-12T18:20:00Z");
  expect(report).toContain("Lint passed. Checking types.");
  expect(report).toContain("atlas");
  expect(report).toContain('mcp:t2 "Check the build": waiting for an answer');
  expect(report).toContain("Which release branch?");
  expect(report).toContain("mcp:t3");
  expect(report).toContain("stale");
  expect(report).not.toContain("Unrelated job");
  expect(calls().some((c) => c.args.includes("mcp:t4"))).toBe(false);
  await t3.poll();
  await t3.poll();
  await t3.poll();
  expect(told.filter((item) => item.text.includes("Which release branch?"))).toHaveLength(1);
  expect(told.filter((item) => item.text.includes("mcp:t3") && item.text.includes("stale"))).toHaveLength(1);
  expect(log.state().t3Threads["mcp:t1"]).toMatchObject({ title: "Fix lint", updatedAt: "2026-12-12T18:20:00Z" });
  log.close();
});

test("the engineer skill and explicit Astra high launch are available through the T3 plugin", async () => {
  const { dir, log, calls, tools, ctx } = setup();
  expect(botSkillNames(ensureBotFolder(dir, cto))).toContain("engineer");
  expect(botSkillNames(ensureBotFolder(dir, { ...cto, apps: [] }))).not.toContain("engineer");
  const input = tools.t3_start!.input.parse({
    project: "kriyan",
    task: "Run the build",
    model: "astra",
    worktree: "main",
    title: "Build",
  });
  await tools.t3_start!.run(input, ctx);
  expect(calls()[0]).toEqual({
    args: [
      "thread",
      "start",
      "--json",
      "--worktree",
      "main",
      "--title",
      "Build",
      "--provider",
      "codex",
      "--model",
      "gpt-6.3-astra",
      "--option",
      "reasoningEffort=high",
      join(dir, "dev", "kriyan"),
      "-",
    ],
    stdin: "Run the build",
  });
  log.close();
});

test("the watcher distinguishes a stopped job from a failed read and never reports another run's reply", async () => {
  const { tools, ctx, log, state, setState, t3, told } = setup();
  await tools.t3_start!.run({ project: "kriyan", task: "Check the build" }, ctx);
  const s = state();
  const thread = s.threads["mcp:t1"];
  thread.status = "failed";
  thread.latestRunId = "new";
  s.messages["mcp:t1"].push({ role: "assistant", text: "Previous success.", runId: "old" });
  setState({ ...s, failShow: "mcp:t1" });
  await t3.poll();
  expect(told).toEqual([]);
  expect(log.state().t3Threads["mcp:t1"]!.status).toBe("running");
  expect(await tools.t3_threads!.run({}, ctx)).toContain("stale");
  setState(s);
  const report = await tools.t3_threads!.run({}, ctx);
  expect(report).toContain("failed");
  expect(report).not.toContain("Previous success");
  await t3.poll();
  await t3.poll();
  expect(told).toEqual([
    {
      botId: "cto",
      text: '[T3] T3 thread "Check the build" (mcp:t1) in kriyan stopped (failed). No current reply. Check the thread before retrying.',
    },
  ]);
  log.close();
});

test("a correction checks the project and stays tracked if the status read fails after T3 queues it", async () => {
  const { dir, log, state, setState, t3, told, tools, calls, ctx } = setup();
  mkdirSync(join(dir, "dev", "atlas"));
  await tools.t3_start!.run({ project: "kriyan", task: "Check the build" }, ctx);
  const s = state();
  s.threads["mcp:t1"].status = "completed";
  s.delivery = "queued";
  s.threads["mcp:t1"].latestRunId = "r1";
  setState(s);
  await t3.poll();
  const correction = { thread: "mcp:t1", project: "kriyan", message: "Check the staging build too." };
  await expect(tools.t3_send!.run({ ...correction, project: "atlas" }, ctx)).rejects.toThrow("Project mismatch");
  setState({ ...s, failShow: "mcp:t1" });
  expect(await tools.t3_send!.run(correction, ctx)).toContain("Queued on mcp:t1");
  expect(log.state().t3Threads["mcp:t1"]!.status).toBe("queued");
  expect(calls().filter((call) => call.args[1] === "send")).toEqual([
    { args: ["thread", "send", "--json", "mcp:t1", "-"], stdin: correction.message },
  ]);
  setState(s);
  await t3.poll();
  expect(told).toHaveLength(1);
  expect(log.state().t3Threads["mcp:t1"]!.status).toBe("queued");
  s.messages["mcp:t1"].push({ role: "assistant", text: "Staging passed.", runId: "r2" });
  s.threads["mcp:t1"].latestRunId = "r2";
  setState(s);
  await t3.poll();
  expect(told.at(-1)?.text).toContain("Staging passed.");
  log.close();
});

test("an untracked follow-up requires the exact project and records the verified owner", async () => {
  const { dir, log, tools, ctx, calls } = setup();
  mkdirSync(join(dir, "dev", "atlas"));
  await tools.t3_start!.run({ project: "kriyan", task: "Check the build" }, ctx);
  log.append({ type: "bot.deleted", botId: "cto" });
  log.append({ type: "bot.created", bot: cto });
  const message = { thread: "mcp:t1", message: "Check the beta build." };
  expect(await tools.t3_send!.run(message, ctx)).toContain("Pass the project");
  await expect(tools.t3_send!.run({ ...message, project: "atlas" }, ctx)).rejects.toThrow("Could not verify");
  expect(await tools.t3_threads!.run({ project: "kriyan" }, ctx)).toContain("untracked");
  await tools.t3_send!.run({ ...message, project: "kriyan" }, ctx);
  expect(calls().filter((call) => call.args[1] === "send")).toHaveLength(1);
  expect(log.state().t3Threads["mcp:t1"]).toMatchObject({ botId: "cto", project: "kriyan" });
  log.close();
});

test("revoking read access with a status sweep in flight withholds the overview and watcher updates", async () => {
  const { tools, ctx, log, t3, told, state, setState } = setup();
  await tools.t3_start!.run({ project: "kriyan", task: "Check the build" }, ctx);
  const s = state();
  s.threads["mcp:t1"].status = "completed";
  setState(s);
  const reading = tools.t3_threads!.run({}, ctx);
  const sweep = t3.poll();
  log.append({ type: "rule.set", app: "plugin.t3", group: "read", action: "never" });
  await expect(reading).rejects.toThrow("Access changed during the read. The result was withheld.");
  await sweep;
  expect(told).toEqual([]);
  expect(log.state().t3Threads["mcp:t1"]!.status).toBe("running");
  log.close();
});

test("a direct CLI launch has no bot owner and the watcher never adopts it", async () => {
  const { dir, log, t3, calls } = setup();
  const cli = Bun.spawn([join(dir, "t3"), "thread", "start", "--json", join(dir, "dev", "kriyan"), "-"], {
    stdin: new Blob(["External task"]),
    stdout: "pipe",
  });
  expect(await cli.exited).toBe(0);
  expect(await new Response(cli.stdout).text()).toContain("mcp:t1");
  await t3.poll();
  expect(calls().map((c) => c.args[1])).toEqual(["start"]);
  expect(log.state().t3Threads).toEqual({});
  log.close();
});

test("live calls read only linked subagents and distinguish thread models, stale reads and recovery", async () => {
  const { log, t3, tools, ctx, state, setState, calls } = setup();
  const call = { botId: "cto", callId: "live-1" };
  log.append({ type: "call.started", ...call, from: "you", reason: null }, { type: "call.answered", ...call });
  await tools.t3_start!.run({ project: "kriyan", task: "Private task text" }, ctx);
  const data = state();
  const parent = data.threads["mcp:t1"];
  parent.projectId = "p1";
  parent.pendingBackgroundTasks = [
    { kind: "subagent", taskId: "a", childThreadId: "child", description: "private brief" },
    { kind: "subagent", taskId: "b", childThreadId: "wrong" },
    { kind: "command", taskId: "c", childThreadId: "unrelated" },
  ];
  parent.blockedOnThreadWait = true;
  for (const id of ["child", "wrong"]) {
    data.threads[id] = {
      ...parent,
      threadId: id,
      model: "gpt-6.2-sol",
      parentThreadId: id === "child" ? "mcp:t1" : "other",
      relationshipToParent: "subagent",
    };
    data.messages[id] = [];
  }
  setState(data);
  await t3.poll();
  const activity = () => log.state().t3Threads["mcp:t1"]!.activity;
  expect(activity()).toMatchObject({
    callId: call.callId,
    model: "claude-opus-5-5",
    waitingOnThread: true,
    subagents: [{ id: "child", model: "gpt-6.2-sol", status: "running" }],
  });
  expect(JSON.stringify(activity())).not.toContain("private");
  expect(
    calls()
      .slice(2)
      .map((c) => c.args.slice(-2)),
  ).toEqual([
    ["--messages", "0"],
    ["--messages", "0"],
  ]);
  setState({ ...data, failShow: "mcp:t1" });
  await t3.poll();
  expect(activity()?.stale).toBe(true);
  delete parent.projectId;
  delete data.threads.child.projectId;
  setState(data);
  await t3.poll();
  expect(activity()?.subagents).toEqual([]);
  parent.pendingBackgroundTasks = [];
  parent.blockedOnThreadWait = false;
  setState(data);
  await t3.poll();
  expect(activity()?.stale).toBeFalsy();
  expect(activity()?.subagents).toEqual([]);
  log.close();
});

test("a queued correction survives replay without showing the preceding active run's model or result", async () => {
  const { dir, log, t3, state, setState } = setup();
  const id = await t3.start("cto", { project: "kriyan", task: "Review the build" });
  const data = state();
  data.delivery = "queued";
  const raw = data.threads[id];
  raw.latestRunId = "r1";
  raw.activeRunId = "r1";
  setState(data);
  await t3.send("cto", id, "Follow up");
  log.close();
  const reopened = openEventLog(join(dir, "e.sqlite"));
  const watcher = createT3(
    { bin: join(dir, "t3"), projects: join(dir, "dev"), baseDir: null, gh: "", model: null },
    { log: reopened, tell: () => {} },
  );
  const call = { botId: "cto", callId: "next" };
  reopened.append({ type: "call.started", ...call, from: "you", reason: null }, { type: "call.answered", ...call });
  await watcher.poll();
  expect(reopened.state().t3Threads[id]).toMatchObject({
    status: "queued",
    expectedRunId: "r2",
    activity: { callId: "next" },
  });
  expect(reopened.state().t3Threads[id]?.activity?.model).toBeUndefined();
  raw.activeRunId = null;
  raw.status = "completed";
  setState(data);
  await watcher.poll();
  expect(reopened.state().t3Threads[id]?.status).toBe("queued");
  expect(reopened.state().t3Threads[id]?.activity?.stale).toBeFalsy();
  raw.latestRunId = "r2";
  raw.status = "completed";
  setState(data);
  await watcher.poll();
  expect(reopened.state().t3Threads[id]).toMatchObject({
    status: "completed",
    activity: { callId: "next", model: "claude-opus-5-5" },
  });
  reopened.close();
});

test("a later run cannot confirm a missed queued turn", async () => {
  const { log, t3, state, setState } = setup();
  const call = { botId: "cto", callId: "live" };
  log.append({ type: "call.started", ...call, from: "you", reason: null }, { type: "call.answered", ...call });
  const id = await t3.start("cto", { project: "kriyan", task: "Review it" });
  const data = state();
  data.delivery = "queued";
  const raw = data.threads[id];
  raw.activeRunId = "r1";
  setState(data);
  await t3.send("cto", id, "Review it again");
  raw.activeRunId = "r3";
  raw.latestRunId = "r3";
  raw.model = "later-model";
  setState(data);
  await t3.poll();
  expect(log.state().t3Threads[id]?.activity?.stale).toBe(true);
  expect(log.state().t3Threads[id]?.activity?.model).toBeUndefined();
  log.close();
});

test("a T3 delegated child can have percent-encoded separators in its thread ID", async () => {
  const { log, t3, state, setState } = setup();
  const call = { botId: "cto", callId: "live" };
  log.append({ type: "call.started", ...call, from: "you", reason: null }, { type: "call.answered", ...call });
  const id = await t3.start("cto", { project: "kriyan", task: "Check the build" });
  const data = state();
  const child = "thread:delegated-task:command%3Amcp%3Afixture%3Adelegate-task%3Areview-1";
  const parent = data.threads[id];
  parent.projectId = "p1";
  parent.pendingBackgroundTasks = [{ kind: "subagent", taskId: "task", childThreadId: child }];
  data.threads[child] = {
    ...parent,
    threadId: child,
    parentThreadId: id,
    relationshipToParent: "subagent",
    model: "gpt-6.2-sol",
  };
  data.messages[child] = [];
  setState(data);
  await t3.poll();
  expect(log.state().t3Threads[id]?.activity?.subagents).toEqual([
    { id: child, model: "gpt-6.2-sol", status: "running" },
  ]);
  log.close();
});

test("a queued correction keeps its identity after starting until its own result is confirmed", async () => {
  const { log, t3, state, setState, told } = setup();
  const call = { botId: "cto", callId: "live" };
  log.append({ type: "call.started", ...call, from: "you", reason: null }, { type: "call.answered", ...call });
  const id = await t3.start("cto", { project: "kriyan", task: "Review it" });
  const data = state();
  data.delivery = "queued";
  const raw = data.threads[id];
  raw.activeRunId = "r1";
  setState(data);
  await t3.send("cto", id, "Review it again");
  raw.activeRunId = "r2";
  setState(data);
  await t3.poll();
  expect(log.state().t3Threads[id]?.status).toBe("running");
  raw.activeRunId = null;
  raw.latestRunId = "r3";
  raw.status = "completed";
  raw.model = "later-model";
  setState(data);
  await t3.poll();
  expect(log.state().t3Threads[id]?.activity?.stale).toBe(true);
  expect(log.state().t3Threads[id]?.activity?.model).toBeUndefined();
  expect(told).toEqual([]);
  raw.latestRunId = "r2";
  raw.model = "expected-model";
  setState(data);
  await t3.poll();
  expect(log.state().t3Threads[id]?.activity?.model).toBe("expected-model");
  expect(log.state().t3Threads[id]?.expectedRunId).toBeUndefined();
  expect(told).toHaveLength(1);
  log.close();
});

test("a tracked thread is one card in its bot's chat that updates in place as the thread moves", async () => {
  const { log, t3, tools, ctx, state, setState } = setup();
  await tools.t3_start!.run({ project: "kriyan", task: "Fix the flaky login test", worktree: "main" }, ctx);
  const cards = () => log.state().bots.cto!.items.filter((i) => i.kind === "note" && i.t3Thread === "mcp:t1");
  expect(cards()).toHaveLength(1);
  const seen = log.state().bots.cto!.items.length;

  const s = state();
  s.threads["mcp:t1"].worktreePath = "/Users/dabot/.t3/worktrees/kriyan/flaky-login";
  s.threads["mcp:t1"].link = "https://app.t3.codes/threads/env/mcp%3At1";
  s.messages["mcp:t1"].push({ role: "assistant", text: "Running tests, 2 of 3 pass.\nLooking at the third." });
  setState(s);
  const before = Date.now();
  await t3.poll();
  expect(log.state().t3Threads["mcp:t1"]).toMatchObject({
    status: "running",
    line: "Running tests, 2 of 3 pass.",
    model: "claude-opus-5-5",
    worktree: "flaky-login",
    link: "https://app.t3.codes/threads/env/mcp%3At1",
  });
  expect(log.state().t3Threads["mcp:t1"]!.lineAt).toBeGreaterThanOrEqual(before);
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

  s.threads["mcp:t1"].status = "waiting";
  s.messages["mcp:t1"].push({ role: "assistant", text: "Should I delete the old fixture?" });
  setState(s);
  await t3.poll();
  expect(threadCard(log.state().t3Threads["mcp:t1"]!, Date.now())).toMatchObject({
    tone: "need",
    status: "Waiting on you",
    line: "Should I delete the old fixture?",
  });

  s.threads["mcp:t1"].status = "completed";
  s.threads["mcp:t1"].pullRequests = [{ url: "https://github.com/k/kriyan/pull/8", number: 8, state: "open" }];
  s.messages["mcp:t1"].push({ role: "assistant", text: "PR #8 is up; the login test passed 20 times in a row." });
  setState(s);
  await t3.poll();
  expect(threadCard(log.state().t3Threads["mcp:t1"]!, Date.now())).toMatchObject({
    tone: "done",
    status: "Done",
    line: "PR #8 is up; the login test passed 20 times in a row.",
    pr: { label: "PR #8 open", url: "https://github.com/k/kriyan/pull/8" },
    canStop: false,
  });
  expect(cards()).toHaveLength(1);
  expect(log.state().bots.cto!.items.length).toBe(seen);
  log.close();
});

test("Stop asks a running thread to stop once, and Reply goes to the thread as his message", async () => {
  const { log, t3, tools, ctx, state, setState, calls } = setup();
  await tools.t3_start!.run({ project: "kriyan", task: "Fix the flaky login test", worktree: "main" }, ctx);
  await t3.stop("mcp:t1");
  await t3.stop("mcp:t1");
  const stops = calls().filter((c) => c.args[1] === "send");
  expect(stops).toEqual([{ args: ["thread", "send", "--json", "mcp:t1", "-"], stdin: STOP_MESSAGE }]);
  expect(threadCard(log.state().t3Threads["mcp:t1"]!, Date.now())).toMatchObject({
    status: "Stopping",
    line: "Asked to stop after this turn",
    canStop: false,
  });

  const s = state();
  s.threads["mcp:t1"].status = "completed";
  s.threads["mcp:t1"].latestRunId = "r2";
  s.messages["mcp:t1"].push({ role: "assistant", text: "Stopped after the fixture change.", runId: "r2" });
  setState(s);
  await t3.poll();
  expect(log.state().t3Threads["mcp:t1"]!.stopAskedAt).toBeUndefined();

  await t3.reply("mcp:t1", "Keep the old fixture and open the PR.");
  expect(calls().findLast((c) => c.args[1] === "send")).toEqual({
    args: ["thread", "send", "--json", "mcp:t1", "-"],
    stdin: "Keep the old fixture and open the PR.",
  });
  expect(log.state().t3Threads["mcp:t1"]!.status).toBe("running");
  await expect(t3.reply("mcp:nope", "Hello there")).rejects.toThrow("Chitti isn't following that thread.");
  log.close();
});

test("a thread never receives a secret, from a reply, a bot's follow-up or a new brief", async () => {
  const { log, t3, tools, ctx, calls } = setup();
  await tools.t3_start!.run({ project: "kriyan", task: "Fix the flaky login test", worktree: "main" }, ctx);
  const sent = calls().length;
  const key = ["sk", "live", "51HxQabcdefghijklmnopqrstuv"].join("_");
  await expect(t3.reply("mcp:t1", `Use ${key}`)).rejects.toThrow("T3 threads never get secrets");
  await expect(tools.t3_send!.run({ thread: "mcp:t1", message: `The key is ${key}` }, ctx)).rejects.toThrow(
    "T3 threads never get secrets",
  );
  await expect(
    tools.t3_start!.run({ project: "kriyan", task: `Deploy with ${key}`, worktree: "main" }, ctx),
  ).rejects.toThrow("T3 threads never get secrets");
  expect(calls().length).toBe(sent);
  expect(calls().some((c) => c.stdin?.includes(key))).toBe(false);
  log.close();
});
