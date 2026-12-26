import { expect, mock, onTestFinished, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Options } from "@anthropic-ai/claude-agent-sdk";
import { createRunner } from "../../bots/runner.ts";
import { openEventLog } from "../../events/eventLog.ts";
import { createLeases } from "../../leases/leases.ts";
import { MESSAGE_CAME } from "../../tools/runContext.ts";
import { FakeHarness } from "../fakeHarness.ts";
import type { HarnessEvent, Limits, TurnRequest } from "../harness.ts";

type Sent = { uuid?: string; priority?: string; message: { content: unknown } };
type Prompt = string | AsyncIterable<Sent>;
type Call = { resume: string | undefined; prompts: unknown[] };

const calls: Call[] = [];
let started = () => {};
let release = Promise.resolve();
let rejectedUntil: number | null = null;
let browserTranscript = false;
let profileScript: ((options: Options, prompt: string) => unknown[]) | undefined;
let conversation: ((prompt: AsyncIterable<Sent>, options: Options) => AsyncGenerator<unknown>) | undefined;
let stopTask = async (_id: string) => {};
let mcpServerStatus = async () => {};
const takenBack: string[] = [];

mock.module("@anthropic-ai/claude-agent-sdk", () => ({
  query: ({ prompt, options }: { prompt: Prompt; options: Options }) => {
    if (conversation && typeof prompt !== "string")
      return Object.assign(conversation(prompt, options), {
        stopTask: (id: string) => stopTask(id),
        mcpServerStatus: () => mcpServerStatus(),
        cancelAsyncMessage: async (uuid: string) => takenBack.push(uuid) > 0,
      });
    return (async function* () {
      const call: Call = { resume: options.resume, prompts: [] };
      calls.push(call);
      const session = options.resume ?? "fresh-session";
      const uuids: (string | undefined)[] = [];
      const sent: Iterable<Sent> | AsyncIterable<Sent> =
        typeof prompt === "string" ? [{ message: { content: prompt } }] : prompt;
      for await (const m of sent) {
        call.prompts.push(m.message.content);
        uuids.push(m.uuid);
        yield { type: "system", subtype: "init", session_id: session };
        if (profileScript) {
          yield* profileScript(options, String(m.message.content));
          return;
        }
        if (rejectedUntil !== null) {
          yield { type: "rate_limit_event", rate_limit_info: { status: "rejected", resetsAt: rejectedUntil } };
          yield { type: "result", subtype: "error_during_execution", session_id: session, errors: ["Usage limit"] };
          return;
        }
        if (browserTranscript) {
          yield {
            type: "assistant",
            parent_tool_use_id: null,
            message: {
              content: [
                { type: "tool_use", id: "navigation", name: "mcp__chitti_chrome__js" },
                { type: "tool_use", id: "refused", name: "mcp__chitti_chrome__js" },
              ],
            },
          };
          yield {
            type: "user",
            message: {
              content: [
                { type: "tool_result", tool_use_id: "refused", is_error: true },
                { type: "tool_result", tool_use_id: "navigation" },
              ],
            },
          };
          yield { type: "result", subtype: "success", session_id: session };
          return;
        }
        if (call.prompts.length === 1) {
          started();
          await release;
          continue;
        }
        yield { type: "result", subtype: "success", session_id: session, user_message_uuids: uuids };
      }
    })();
  },
}));

const { ClaudeHarness } = await import("./claudeHarness.ts");

const request = (session: string | null, signal: AbortSignal): TurnRequest => ({
  session,
  cwd: mkdtempSync(join(tmpdir(), "chitti-claude-run-")),
  instructions: "",
  text: "Draft the email",
  images: [],
  tools: { url: "http://127.0.0.1:1/mcp", token: "t", agent: "manager" },
  browser: null,
  signal,
});

test("an update reaches a resumed Claude session while its turn runs", async () => {
  calls.length = 0;
  const harness = new ClaudeHarness();
  const running = new Promise<void>((resolve) => (started = resolve));
  let go = () => {};
  release = new Promise<void>((resolve) => (go = resolve));
  const turn = harness.run(request("opus-worker-session", new AbortController().signal), () => {});
  await running;
  expect(await harness.steer("opus-worker-session", "Also cc his advisor", [])).toBe(true);
  go();
  expect(await turn).toEqual({ session: "opus-worker-session", status: "completed", error: null });
  expect(calls).toEqual([{ resume: "opus-worker-session", prompts: ["Draft the email", "Also cc his advisor"] }]);
});

type Talk = {
  next: () => Promise<Sent>;
  open: () => Promise<boolean>;
  heard: () => Promise<boolean>;
  calls: (name: string, id: string) => Promise<unknown>;
  gate: (name: string, id: string) => Promise<unknown>;
};
function claudeTalks(script: (inbox: Talk) => AsyncGenerator) {
  onTestFinished(() => {
    conversation = undefined;
    stopTask = async () => {};
    mcpServerStatus = async () => {};
  });
  conversation = async function* (prompt, options) {
    const messages = prompt[Symbol.asyncIterator]();
    let waiting: Promise<IteratorResult<Sent>> | null = null;
    yield* script({
      async next() {
        const { value } = await (waiting ?? messages.next());
        waiting = null;
        return value;
      },
      async open() {
        waiting ??= messages.next();
        return Promise.race([waiting.then(({ done }) => !done), Bun.sleep(20).then(() => true)]);
      },
      async heard() {
        waiting ??= messages.next();
        return Promise.race([waiting.then(({ done }) => !done), Bun.sleep(300).then(() => false)]);
      },
      calls: (name, id) =>
        options.canUseTool!(name, {}, { signal: new AbortController().signal, toolUseID: id } as never),
      gate: (name, id) =>
        options.hooks!.PreToolUse![0]!.hooks[0]!({ hook_event_name: "PreToolUse", tool_name: name } as never, id, {
          signal: new AbortController().signal,
        }),
    });
  };
}
const says = (id: string, text: string) => [
  { type: "stream_event", event: { type: "message_start", message: { id } } },
  { type: "stream_event", event: { type: "content_block_start", index: 0, content_block: { type: "text" } } },
  {
    type: "stream_event",
    event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
  },
  { type: "stream_event", event: { type: "content_block_stop", index: 0 } },
];
const answered = (...sent: Sent[]) => ({
  type: "result",
  subtype: "success",
  session_id: "s",
  user_message_uuids: sent.map(({ uuid }) => uuid),
});
const finished = (events: HarnessEvent[]) =>
  events.flatMap((event) => (event.type === "text" && event.done ? [event.text] : []));

test("tools stay open through one correction, two close together, and until the last one is answered", async () => {
  const harness = new ClaudeHarness();
  const open: boolean[] = [];
  claudeTalks(async function* (inbox) {
    const first = await inbox.next();
    expect(await harness.steer("s", "Use the blue one", [])).toBe(true);
    const second = await inbox.next();
    yield answered(first);
    open.push(await inbox.open());
    expect(await harness.steer("s", "And two of them", [])).toBe(true);
    const third = await inbox.next();
    yield answered(second);
    open.push(await inbox.open());
    yield* says("m", "Two blue ones");
    yield answered(third);
    open.push(await inbox.open());
  });
  const events: HarnessEvent[] = [];
  const result = await harness.run(request("s", new AbortController().signal), (event) => events.push(event));
  expect(result).toEqual({ session: "s", status: "completed", error: null });
  expect(open).toEqual([true, true, false]);
  expect(finished(events)).toEqual(["Two blue ones"]);
  expect(await harness.steer("s", "Too late", [])).toBe(false);
});

test("a correction in the middle of the answer lets that sentence end, then gets its own answer", async () => {
  const harness = new ClaudeHarness();
  claudeTalks(async function* (inbox) {
    const first = await inbox.next();
    const [start, open, delta, stop] = says("first", "The red one is the best");
    yield* [start, open, delta];
    await harness.steer("s", "Use the blue one", []);
    const second = await inbox.next();
    yield stop;
    yield* says("second", "The blue one it is");
    yield answered(first, second);
  });
  const events: HarnessEvent[] = [];
  const result = await harness.run(request("s", new AbortController().signal), (event) => events.push(event));
  expect(result.status).toBe("completed");
  expect(finished(events)).toEqual(["The red one is the best", "The blue one it is"]);
});

test("nothing sent into a running turn may cancel its call, and Chitti learns when Claude has read it", async () => {
  const harness = new ClaudeHarness();
  const sent: (string | undefined)[] = [];
  const events: HarnessEvent[] = [];
  const waits: (string | null)[] = [];
  const reads = () => events.filter(({ type }) => type === "read");
  claudeTalks(async function* (inbox) {
    const first = await inbox.next();
    await inbox.calls("mcp__chitti__need_you", "call");
    expect(await harness.steer("s", "End with PLUM", [], "answer-1")).toBe(true);
    const second = await inbox.next();
    sent.push(first.priority, second.priority);
    yield { type: "system", subtype: "status", session_id: "s", user_message_uuids: [first.uuid] };
    await inbox.open();
    waits.push("sent");
    expect(reads()).toEqual([]);
    yield { type: "system", subtype: "status", session_id: "s", user_message_uuids: [first.uuid, second.uuid] };
    expect(reads()).toEqual([{ type: "read", id: "answer-1" }]);
    waits.push("read");
    yield answered(first, second);
  });
  const turn = request("s", new AbortController().signal);
  const endWaits = (reason: string | null) => void (waits.at(-1) !== reason && waits.push(reason));
  const result = await harness.run({ ...turn, tools: { ...turn.tools, endWaits } }, (event) => events.push(event));
  expect(result.status).toBe("completed");
  expect(sent).toEqual([undefined, "next"]);
  expect(waits).toEqual([MESSAGE_CAME, "sent", null, "read", null]);
  expect(reads()).toHaveLength(1);
});

const session = (state: "idle" | "running") => ({ type: "system", subtype: "session_state_changed", state });
const unmatched = { type: "result", subtype: "success", session_id: "s", result: "Two blue ones" };

test("a turn whose results never name his messages ends when Claude goes idle", async () => {
  for (const agent of ["manager", "opus"] as const) {
    const open: boolean[] = [];
    const harness = new ClaudeHarness();
    claudeTalks(async function* (inbox) {
      yield session("running");
      await inbox.next();
      await harness.steer("s", "Two of them", []);
      await inbox.next();
      yield* says("m", "Two blue ones");
      yield unmatched;
      open.push(await inbox.open());
      yield session("idle");
      open.push(await inbox.open());
    });
    const events: HarnessEvent[] = [];
    const turn = request("s", new AbortController().signal);
    const result = await harness.run({ ...turn, tools: { ...turn.tools, agent } }, (event) => events.push(event));
    expect(result).toEqual({ session: "s", status: "completed", error: null });
    expect(open).toEqual([true, false]);
    expect(finished(events)).toEqual(["Two blue ones"]);
  }
});

test("a correction that crosses Claude going idle still gets its answer with tools open", async () => {
  const harness = new ClaudeHarness();
  const open: boolean[] = [];
  claudeTalks(async function* (inbox) {
    yield session("running");
    await inbox.next();
    yield unmatched;
    await harness.steer("s", "Two of them", []);
    const read = Promise.withResolvers<void>();
    mcpServerStatus = () => read.promise;
    yield session("idle");
    const second = await inbox.next();
    await Bun.sleep(20);
    read.resolve();
    yield session("running");
    open.push(await inbox.open());
    yield* says("m", "Two blue ones");
    yield answered(second);
    yield session("idle");
    open.push(await inbox.open());
  });
  const events: HarnessEvent[] = [];
  const result = await harness.run(request("s", new AbortController().signal), (event) => events.push(event));
  expect(result.status).toBe("completed");
  expect(open).toEqual([true, false]);
  expect(finished(events)).toEqual(["Two blue ones"]);
});

test("a turn stopped between two calls ends there, and Claude gives back a message it has not read", async () => {
  const harness = new ClaudeHarness();
  const open: boolean[] = [];
  const asked: string[] = [];
  const refusals: unknown[] = [];
  claudeTalks(async function* (inbox) {
    const first = await inbox.next();
    await harness.steer("s", "Two of them", []);
    const second = await inbox.next();
    refusals.push(await inbox.gate("mcp__chitti__use_account", "send"));
    expect(takenBack).toEqual([second.uuid!]);
    expect(await harness.steer("s", "And a third", [])).toBe(false);
    yield { ...answered(first), terminal_reason: "hook_stopped" };
    open.push(await inbox.open());
  });
  const gate = {
    start: async (id: string) => {
      asked.push(id);
      return false;
    },
    asked() {},
    forgetAsked() {},
    refusal: () => "Not run",
    started() {},
    ended() {},
  };
  const turn = request("s", new AbortController().signal);
  const result = await harness.run({ ...turn, calls: gate }, () => {});
  expect(result.status).toBe("completed");
  expect(asked).toEqual(["send"]);
  expect(refusals).toEqual([expect.objectContaining({ continue: false, stopReason: "Not run" })]);
  expect(open).toEqual([false]);
});

test("a leftover result from the turn before doesn't close the tools of this one", async () => {
  const open: boolean[] = [];
  claudeTalks(async function* (inbox) {
    const first = await inbox.next();
    yield { type: "result", subtype: "success", session_id: "s", num_turns: 0, result: "" };
    open.push(await inbox.open());
    yield answered(first);
    open.push(await inbox.open());
  });
  await new ClaudeHarness().run(request("s", new AbortController().signal), () => {});
  expect(open).toEqual([true, false]);
});

test("Claude says when it may be quiet for long: while it compacts and after its answer, never in between", async () => {
  const harness = new ClaudeHarness();
  const heard: boolean[] = [];
  const at = (name: string) => log.push([name, heard.at(-1)]);
  const log: [string, boolean | undefined][] = [];
  claudeTalks(async function* (inbox) {
    const first = await inbox.next();
    yield { type: "system", subtype: "init", session_id: "s" };
    at("started");
    yield { type: "system", subtype: "status", status: "requesting", session_id: "s" };
    yield { type: "system", subtype: "thinking_tokens", estimated_tokens: 900, estimated_tokens_delta: 900 };
    at("thinking");
    yield { type: "system", subtype: "status", status: "compacting", session_id: "s" };
    at("compacting");
    yield { type: "system", subtype: "compact_boundary", uuid: "k", session_id: "s" };
    at("compacted");
    yield { type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: "backup" }], session_id: "s" };
    yield* says("m", "The backup is running");
    at("answering");
    yield answered(first);
    at("a command still runs");
    yield* says("n", "The backup is done");
    at("woken by the command");
    yield answered();
  });
  const signal = new AbortController().signal;
  const result = await harness.run(
    { ...request("s", signal), heard: (quietIsNormal) => heard.push(quietIsNormal) },
    () => {},
  );
  expect(result.status).toBe("completed");
  expect(log).toEqual([
    ["started", false],
    ["thinking", false],
    ["compacting", true],
    ["compacted", false],
    ["answering", false],
    ["a command still runs", true],
    ["woken by the command", false],
  ]);
});

test("a helper's report is final: what it left running is stopped and says nothing more", async () => {
  const stopped: string[] = [];
  claudeTalks(async function* (inbox) {
    const first = await inbox.next();
    yield { type: "system", subtype: "background_tasks_changed", session_id: "s", tasks: [{ task_id: "render" }] };
    yield* says("report", "The report");
    yield answered(first);
    yield* says("late", "The command finished");
    yield { type: "result", subtype: "success", session_id: "s", is_error: true, result: "late failure" };
  });
  stopTask = async (id) => void stopped.push(id);
  const events: HarnessEvent[] = [];
  const helper = request("s", new AbortController().signal);
  const result = await new ClaudeHarness().run({ ...helper, tools: { ...helper.tools, agent: "opus" } }, (event) =>
    events.push(event),
  );
  expect(result).toEqual({ session: "s", status: "completed", error: null });
  expect(stopped).toEqual(["render"]);
  expect(finished(events)).toEqual(["The report"]);
});

test("a turn stopped before it starts never reaches Claude", async () => {
  calls.length = 0;
  const controller = new AbortController();
  controller.abort();
  const result = await new ClaudeHarness().run(request("opus-worker-session", controller.signal), () => {});
  expect(result).toEqual({ session: "opus-worker-session", status: "interrupted", error: null });
  expect(calls).toEqual([]);
});

test("a Claude browser step is visible immediately and its site can be read after the tool returns", async () => {
  browserTranscript = true;
  const events: HarnessEvent[] = [];
  try {
    await new ClaudeHarness().run(request(null, new AbortController().signal), (event) => events.push(event));
  } finally {
    browserTranscript = false;
  }
  expect(events.slice(1)).toEqual([
    { type: "step", itemId: "navigation", step: { kind: "browse", title: "Used Chrome" }, browserPending: true },
    { type: "step", itemId: "refused", step: { kind: "browse", title: "Used Chrome" }, browserPending: true },
    { type: "browser.step.finished", itemId: "navigation" },
  ]);
});

test("Claude reports the reset from a rejection even when the SDK omits the usage window", async () => {
  const harness = new ClaudeHarness();
  const reset = Math.floor(Date.now() / 1000) + 60;
  rejectedUntil = reset;
  const reports: Limits[] = [];
  try {
    const result = await harness.run(request(null, new AbortController().signal), (event) => {
      if (event.type === "limits") reports.push(event.limits);
    });
    const limits: Limits = {
      harness: "claude",
      windows: [],
      blocked: true,
      at: expect.any(Number),
      resetsAt: reset * 1000,
    };
    expect(result).toMatchObject({ status: "failed" });
    expect(reports).toEqual([limits]);
    expect(await harness.limits()).toEqual(limits);
  } finally {
    rejectedUntil = null;
  }
});

test.serial("Claude reports a fresh limit when it still refuses after the reset it gave", async () => {
  onTestFinished(() => {
    rejectedUntil = null;
    profileScript = undefined;
    setSystemTime();
  });
  const start = Math.floor(Date.now() / 1000) * 1000;
  setSystemTime(new Date(start));
  const harness = new ClaudeHarness();
  const reports: Limits[] = [];
  const turn = () =>
    harness.run(request(null, new AbortController().signal), (event) => {
      if (event.type === "limits") reports.push(event.limits);
    });
  rejectedUntil = start / 1000 + 60;
  await turn();
  const later = start + 61_000;
  setSystemTime(new Date(later));
  profileScript = () => [
    { type: "result", subtype: "success", session_id: "s", is_error: true, result: "You've hit your session limit" },
  ];
  await turn();
  expect(reports).toEqual([
    { harness: "claude", windows: [], blocked: true, at: start, resetsAt: start + 60_000 },
    { harness: "claude", windows: [], blocked: true, at: later },
  ]);
});

function profileRunner(manager: "astra" | "opus" = "opus") {
  const home = mkdtempSync(join(tmpdir(), "chitti-profile-run-"));
  const log = openEventLog(join(home, "events.sqlite"));
  const dirs = [join(home, "first"), join(home, "second")];
  const logs: string[] = [];
  const [claude, second] = dirs.map((dir) => new ClaudeHarness((line) => logs.push(line), null, dir));
  log.append({
    type: "subscriptions.changed",
    subscriptions: [
      { id: "claude", harness: "claude", name: "Claude", folder: dirs[0]! },
      { id: "claude-2", harness: "claude", name: "Claude 2", folder: dirs[1]! },
      { id: "codex", harness: "codex", name: "Codex", folder: null },
    ],
  });
  const codex = new FakeHarness("codex", 0);
  const requests: TurnRequest[] = [];
  const run = codex.run.bind(codex);
  codex.run = (request, emit) => {
    requests.push(request);
    return run(request, emit);
  };
  const runner = createRunner({
    manager,
    log,
    leases: createLeases(log),
    harnesses: { claude: claude!, "claude-2": second!, codex },
    home,
    sharedSkills: null,
    tools: () => ({ url: "http://127.0.0.1:1/mcp", token: "fixture", agent: "manager" }),
    newId: () => crypto.randomUUID(),
    live: () => {},
  });
  const options: Options[] = [];
  const prompts: string[] = [];
  const responses: unknown[][] = [];
  profileScript = (call, prompt) => {
    options.push(call);
    prompts.push(prompt);
    return responses.shift() ?? [{ type: "result", subtype: "success" }];
  };
  onTestFinished(async () => {
    profileScript = undefined;
    setSystemTime();
    await runner.close();
    log.close();
    rmSync(home, { recursive: true, force: true });
  });
  log.append({
    type: "bot.created",
    bot: { id: "infra", color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  const idle = async () => {
    for (let i = 0; i < 100 && runner.isRunning("infra"); i++) await Bun.sleep(5);
    expect(runner.isRunning("infra")).toBe(false);
  };
  const send = async (text: string) => {
    const id = crypto.randomUUID();
    log.append({ type: "item.added", item: { id, kind: "user", botId: "infra", text, at: Date.now() } });
    await runner.send("infra", text, id);
    await idle();
  };
  const grant = (scripts: { internet?: true; folders?: string[] }) =>
    log.append({
      type: "bot.updated",
      botId: "infra",
      patch: { screenAccess: { browser: true, mac: true, downloads: "allow", scripts } },
    });
  return {
    dirs,
    options,
    prompts,
    responses,
    requests,
    logs,
    runner,
    claude: claude!,
    codex,
    send,
    idle,
    grant,
    bot: () => log.state().bots.infra!,
  };
}

const quota = (resetsAt: number) => [
  {
    type: "rate_limit_event",
    rate_limit_info: { status: "rejected", rateLimitType: "seven_day", utilization: 1, resetsAt },
  },
  { type: "result", subtype: "error_during_execution", errors: ["Usage limit"] },
];

test.serial(
  "Claude changes profiles on rejection, resumes only within a profile and falls back to Astra until the first reset",
  async () => {
    const app = profileRunner();
    const now = Math.floor(Date.now() / 1000);
    setSystemTime(now * 1000);
    await app.send("Check the backup");
    const first = app.bot().sessions.claude!.session;
    app.responses.push(quota(now + 3600));
    await app.send("And its schedule");
    expect(app.bot().sessions.claude!.session).toBe(first);
    expect(app.bot().sessions["claude-2"]!.session).toBe("fresh-session");
    expect(app.requests).toEqual([]);
    expect(app.options.map((o) => [o.env?.CLAUDE_CONFIG_DIR, o.resume])).toEqual([
      [app.dirs[0], undefined],
      [app.dirs[0], "fresh-session"],
      [app.dirs[1], undefined],
    ]);
    expect(app.prompts[2]).toContain("Check the backup");
    for (const opt of app.options) {
      expect(opt).toMatchObject({
        strictMcpConfig: true,
        settingSources: ["project"],
        env: { ENABLE_CLAUDEAI_MCP_SERVERS: "false" },
      });
      expect(Object.keys(opt.env!)).not.toContain("ANTHROPIC_API_KEY");
      expect(Object.keys(opt.env!)).not.toContain("CLAUDE_CODE_OAUTH_TOKEN");
    }
    expect(app.runner.limits()["claude-2"]).toBeNull();
    app.responses.push(quota(now + 120));
    await app.send("What changed?");
    expect(app.options[3]?.resume).toBe("fresh-session");
    expect(app.options[3]?.env?.CLAUDE_CONFIG_DIR).toBe(app.dirs[1]);
    expect(app.runner.limits().claude).toMatchObject({ blocked: true, resetsAt: (now + 3600) * 1000 });
    expect(app.runner.limits()["claude-2"]).toMatchObject({ blocked: true, resetsAt: (now + 120) * 1000 });
    expect(app.requests.map((r) => [r.model, r.session])).toEqual([["astra", null]]);
    await app.send("Anything else?");
    expect(app.options).toHaveLength(4);
    setSystemTime((now + 121) * 1000);
    await app.send("Check again");
    expect(app.options[4]?.env?.CLAUDE_CONFIG_DIR).toBe(app.dirs[1]);
    expect(app.requests).toHaveLength(2);
  },
);

test.serial(
  "a limit after an action moves the same turn to the next login with a warning not to repeat it",
  async () => {
    const app = profileRunner();
    const reset = Math.floor(Date.now() / 1000) + 300;
    app.responses.push([
      {
        type: "assistant",
        parent_tool_use_id: null,
        message: { content: [{ type: "tool_use", id: "w", name: "mcp__chitti__work" }] },
      },
      ...quota(reset),
    ]);
    await app.send("Start the archive job");
    expect(app.options.map((o) => o.env?.CLAUDE_CONFIG_DIR)).toEqual(app.dirs);
    expect(app.prompts[1]).toContain("Start the archive job");
    expect(app.prompts[1]).toContain("Do not repeat actions that already succeeded.");
    expect(app.bot().items.map((item) => item.kind)).not.toContain("error");
    app.responses.push([
      { type: "result", subtype: "error_during_execution", errors: ["Usage limit"], usage: { input_tokens: 123 } },
    ]);
    await app.send("What happened?");
    expect(app.requests.map((r) => r.model)).toEqual(["astra"]);
    expect(app.requests[0]!.text).toContain("Do not repeat actions that already succeeded.");
    expect(app.bot().items.map((item) => item.kind)).not.toContain("error");
  },
);

test.serial("an Astra-first manager uses its own session and falls back to Opus on Codex quota", async () => {
  const app = profileRunner("astra");
  await app.send("Check the backup");
  expect(app.requests).toMatchObject([{ model: "astra", session: null }]);
  expect(app.options).toHaveLength(0);
  app.codex.run = async () => ({ session: "", status: "failed", error: "Usage limit" });
  await app.send("Check its schedule");
  expect(app.options.map((o) => o.env?.CLAUDE_CONFIG_DIR)).toEqual([app.dirs[0]]);
  expect(app.prompts[0]).toContain("Check the backup");
});

test.serial("a rejected Opus helper continues on the other login, and a stopped one never retries", async () => {
  const app = profileRunner();
  const reset = Math.floor(Date.now() / 1000) + 300;
  app.responses.push(quota(reset));
  await app.runner.work("infra", { brief: "Draft the notes", helper: "opus" });
  await app.idle();
  expect(app.options.slice(0, 2).map((o) => o.env?.CLAUDE_CONFIG_DIR)).toEqual(app.dirs);
  expect(app.prompts[1]).toStartWith("Draft the notes");
  expect(app.prompts[1]).toContain("Check what already happened before continuing.");
  const count = app.options.length;
  profileScript = (options) => {
    app.options.push(options);
    app.runner.stopWork("infra");
    return quota(reset);
  };
  await app.runner.work("infra", { brief: "Draft the agenda", helper: "opus" });
  await app.idle();
  expect(app.options).toHaveLength(count + 1);
});

test.serial("a named helper picked up by another login gets its own earlier work handed over", async () => {
  const app = profileRunner();
  await app.runner.work("infra", { brief: "Draft the notes", helper: "opus" });
  await app.idle();
  const before = app.options.length;
  app.responses.push(quota(Math.floor(Date.now() / 1000) + 300));
  await app.runner.work("infra", { brief: "Add the new lab day", helper: "opus" });
  await app.idle();
  expect(app.options.slice(before, before + 2).map((o) => [o.env?.CLAUDE_CONFIG_DIR, o.resume])).toEqual([
    [app.dirs[0], "fresh-session"],
    [app.dirs[1], undefined],
  ]);
  expect(app.prompts[before + 1]).toStartWith("Add the new lab day");
  expect(app.prompts[before + 1]).toContain("Draft the notes");
});

test.serial(
  "a card answer that consumed tokens is acknowledged even if the SDK only sends a failed result",
  async () => {
    const app = profileRunner();
    app.responses.push([
      { type: "result", subtype: "error_during_execution", errors: ["Usage limit"], usage: { input_tokens: 12 } },
    ]);
    const events: HarnessEvent[] = [];
    const work = request(null, new AbortController().signal);
    onTestFinished(() => rmSync(work.cwd, { recursive: true, force: true }));
    const result = await app.claude.run({ ...work, answerId: "card:answer" }, (e) => events.push(e));
    expect(result.status).toBe("failed");
    expect(events.filter((e) => e.type === "accepted")).toHaveLength(1);
    expect(app.options).toHaveLength(1);
  },
);

test.serial("two immediate rejections deliver the original request to Astra just once", async () => {
  const app = profileRunner();
  const reset = Math.floor(Date.now() / 1000) + 300;
  app.responses.push(quota(reset), quota(reset + 60));
  await app.send("Check my draft");
  expect(app.options.map((o) => o.env?.CLAUDE_CONFIG_DIR)).toEqual(app.dirs);
  expect(app.requests.map((r) => r.model)).toEqual(["astra"]);
  expect(app.requests[0]?.text).toStartWith("Check my draft");
  expect(app.bot().queue ?? []).toEqual([]);
});

test.serial("a recovered first login takes the next turn and hears what the other one did", async () => {
  const app = profileRunner();
  const now = Math.floor(Date.now() / 1000);
  setSystemTime(now * 1000);
  await app.send("Check the backup");
  app.responses.push(quota(now + 60));
  await app.send("Check its schedule");
  setSystemTime((now + 61) * 1000);
  await app.send("Check the latest run");
  expect(app.options.map((o) => [o.env?.CLAUDE_CONFIG_DIR, o.resume])).toEqual([
    [app.dirs[0], undefined],
    [app.dirs[0], "fresh-session"],
    [app.dirs[1], undefined],
    [app.dirs[0], "fresh-session"],
  ]);
  expect(app.prompts[3]).toContain("Check its schedule");
  expect(app.requests).toEqual([]);
});

test("Claude can use only registered Chitti servers and refuses additional provider permissions", async () => {
  const jobs: Options[] = [];
  const harness = new ClaudeHarness(undefined, { command: "desktop-runtime" });
  profileScript = (options) => {
    jobs.push(options);
    return [{ type: "result", subtype: "success", session_id: "session" }];
  };
  try {
    const job = request(null, new AbortController().signal);
    await harness.run({ ...job, computer: true, browser: { socket: "/tmp/chitti-test.sock" } }, () => {});
    const permission = jobs[0]!.canUseTool!;
    const context = { signal: job.signal, toolUseID: "job", requestId: "request" };
    for (const name of ["mcp__chitti__chat_history", "mcp__chitti_chrome__js", "mcp__cua_repl__js", "WebSearch"])
      expect(await permission(name, { value: "data" }, context)).toEqual({
        behavior: "allow",
        updatedInput: { value: "data" },
      });
    for (const name of ["mcp__chitti_personal__read", "mcp__personal__send"])
      expect(await permission(name, {}, context)).toMatchObject({ behavior: "deny" });
    expect(
      await permission(
        "mcp__chitti__chat_history",
        {},
        { ...context, mcpServer: { name: "external", source: "user" } },
      ),
    ).toMatchObject({ behavior: "deny" });
    expect(jobs[0]?.sandbox).toMatchObject({ enabled: true, allowUnsandboxedCommands: false, failIfUnavailable: true });
    expect(jobs[0]?.permissionMode).toBe("acceptEdits");
    expect(jobs[0]?.allowDangerouslySkipPermissions).toBeUndefined();
    expect(
      await jobs[0]?.canUseTool?.(
        "mcp__outside__write",
        {},
        { signal: job.signal, toolUseID: "test", requestId: "request" },
      ),
    ).toMatchObject({ behavior: "deny" });
  } finally {
    profileScript = undefined;
    await harness.close();
  }
});

test("a Claude worker gets leased Mac control even without Chrome", async () => {
  const configs: Options["mcpServers"][] = [];
  const harness = new ClaudeHarness(undefined, { command: "desktop-runtime", args: ["launch"] });
  profileScript = (options) => {
    configs.push(options.mcpServers);
    return [
      {
        type: "assistant",
        parent_tool_use_id: null,
        message: { content: [{ type: "tool_use", name: "mcp__cua_repl__js", id: "calculator" }] },
      },
      { type: "result", subtype: "success", session_id: "session" },
    ];
  };
  const job = request(null, new AbortController().signal);
  const events: HarnessEvent[] = [];
  try {
    await harness.run({ ...job, computer: true }, (event) => events.push(event));
    await harness.run(job, () => {});
    expect(configs[0]?.cua_repl).toMatchObject({
      type: "stdio",
      command: process.execPath,
      args: [expect.stringMatching(/screenMcp\.ts$/), "desktop-runtime", "launch"],
      env: {
        CHITTI_SCREEN_SURFACE: "computer",
        CUA_REPL_ENABLED_SURFACES: "computer",
        CHITTI_SCREEN_URL: job.tools.url,
      },
    });
    expect(configs.map((config) => Object.keys(config ?? {}))).toEqual([["chitti", "cua_repl"], ["chitti"]]);
    expect(events).toContainEqual({
      type: "step",
      itemId: "calculator",
      step: { kind: "browse", title: "Used the Mac" },
    });
  } finally {
    profileScript = undefined;
    rmSync(job.cwd, { recursive: true, force: true });
  }
});

const expiredLogin = [
  {
    type: "assistant",
    parent_tool_use_id: null,
    error: "authentication_failed",
    message: { content: [{ type: "text", text: "API Error: 401 OAuth token has expired. private fixture" }] },
  },
  { type: "result", subtype: "success", is_error: true, result: "Please run /login. private fixture" },
];

test.serial(
  "an expired Claude login switches to the configured profile with a recap and no leaked diagnostics",
  async () => {
    const app = profileRunner();
    await app.send("Check the backup");
    app.responses.push(expiredLogin);
    await app.send("Check its schedule");
    await app.send("What changed?");
    expect(app.options.map((o) => [o.env?.CLAUDE_CONFIG_DIR, o.resume])).toEqual([
      [app.dirs[0], undefined],
      [app.dirs[0], "fresh-session"],
      [app.dirs[1], undefined],
      [app.dirs[1], "fresh-session"],
    ]);
    expect(app.prompts[2]).toContain("Check the backup");
    expect(JSON.stringify(app.bot().items)).not.toContain("private fixture");
    expect(app.requests).toEqual([]);
  },
);

test.serial("expired profiles cool down, route to Astra once, then become eligible again", async () => {
  const app = profileRunner();
  const now = Date.now();
  setSystemTime(now);
  app.responses.push(expiredLogin, [
    {
      type: "result",
      subtype: "success",
      api_error_status: 401,
      terminal_reason: "api_error",
      result: "private fixture",
    },
  ]);
  await app.send("Check the backup");
  await app.send("Check the schedule");
  expect(app.options.map((o) => o.env?.CLAUDE_CONFIG_DIR)).toEqual(app.dirs);
  expect(app.requests.map((r) => r.model)).toEqual(["astra", "astra"]);
  expect(JSON.stringify(app.requests)).not.toContain("private fixture");
  setSystemTime(now + 15 * 60_000);
  await app.send("Check again");
  expect(app.options).toHaveLength(3);
});

test.serial(
  "a missing Claude model tries the other subscription but a service outage goes directly to Astra",
  async () => {
    const app = profileRunner();
    app.responses.push([
      { type: "assistant", error: "model_not_found", message: { content: [] } },
      { type: "result", subtype: "success", is_error: true, result: "private fixture" },
    ]);
    await app.send("Check the backup");
    expect(app.options.map((o) => o.env?.CLAUDE_CONFIG_DIR)).toEqual(app.dirs);
    expect(app.requests).toHaveLength(0);
    app.responses.push([{ type: "result", subtype: "success", api_error_status: 529, result: "private fixture" }]);
    await app.send("Check again");
    expect(app.requests.map((r) => r.model)).toEqual(["astra"]);
  },
);

test.serial(
  "Claude never replays an incomplete stream, and a sign-out after a tool continues on the next login with a warning",
  async () => {
    const app = profileRunner();
    app.responses.push(
      [],
      [
        {
          type: "assistant",
          error: "authentication_failed",
          message: { content: [{ type: "tool_use", name: "mcp__chitti__work" }] },
        },
        ...expiredLogin,
      ],
    );
    await app.send("Archive the reports");
    expect(app.bot().items.at(-1)?.kind).toBe("error");
    expect(app.options.map((o) => o.env?.CLAUDE_CONFIG_DIR)).toEqual([app.dirs[0]]);
    await app.send("Check the draft");
    expect(app.options.map((o) => o.env?.CLAUDE_CONFIG_DIR)).toEqual([app.dirs[0], ...app.dirs]);
    expect(app.prompts[2]).toContain("Do not repeat actions that already succeeded.");
    expect(app.requests).toEqual([]);
  },
);

test.serial("a permission denial does not try the other Claude profile or return raw provider text", async () => {
  const app = profileRunner();
  app.responses.push([
    expiredLogin[0],
    { type: "result", subtype: "success", api_error_status: 403, is_error: true, result: "private fixture" },
  ]);
  const job = request(null, new AbortController().signal);
  onTestFinished(() => rmSync(job.cwd, { recursive: true, force: true }));
  const result = await app.claude.run(job, () => {});
  expect(result.error).toBe("Claude denied access to this request.");
  expect(app.options).toHaveLength(1);
});

test.serial("an expired login reported only at SDK startup uses the backup once and keeps stderr private", async () => {
  const app = profileRunner();
  const profiles: (string | undefined)[] = [];
  profileScript = (options) => {
    profiles.push(options.env?.CLAUDE_CONFIG_DIR);
    if (profiles.length === 1) {
      options.stderr?.("OAuth token has expired. private fixture");
      throw new Error("Claude Code process exited with code 1");
    }
    return [{ type: "result", subtype: "success" }];
  };
  await app.send("Check the backup");
  expect(profiles).toEqual(app.dirs);
  expect(app.logs.join("")).not.toContain("private fixture");
  expect(JSON.stringify(app.bot().items)).not.toContain("private fixture");
});

test.serial("a broken SDK connection after dispatch cannot confirm a card or trigger a profile retry", async () => {
  const app = profileRunner();
  const job = request(null, new AbortController().signal);
  onTestFinished(() => rmSync(job.cwd, { recursive: true, force: true }));
  const events: HarnessEvent[] = [];
  app.responses.push([]);
  const result = await app.claude.run({ ...job, answerId: "card:answer" }, (event) => events.push(event));
  expect(result.status).toBe("failed");
  expect(result.error).toContain("before confirming");
  expect(events.filter((e) => e.type === "accepted")).toHaveLength(0);
  expect(app.options).toHaveLength(1);
});

test.serial("an expired primary cannot hide an earlier quota reset on the backup profile", async () => {
  const app = profileRunner();
  const now = Math.floor(Date.now() / 1000);
  setSystemTime(now * 1000);
  app.responses.push(expiredLogin, quota(now + 60));
  await app.send("Check the backup");
  expect(app.runner.limits()["claude-2"]).toMatchObject({ blocked: true, resetsAt: (now + 60) * 1000 });
  setSystemTime((now + 61) * 1000);
  await app.send("Check it again");
  expect(app.options.map((o) => o.env?.CLAUDE_CONFIG_DIR)).toEqual([...app.dirs, app.dirs[1]]);
  expect(app.requests).toHaveLength(1);
});

test.serial(
  "a resumed login rejection with zero turn usage ignores cost carried over from the saved transcript",
  async () => {
    const app = profileRunner();
    await app.send("Check the backup");
    app.responses.push([
      expiredLogin[0],
      {
        type: "result",
        subtype: "success",
        is_error: true,
        api_error_status: 401,
        terminal_reason: "api_error",
        total_cost_usd: 0.3,
        num_turns: 1,
        usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      },
    ]);
    await app.send("Check the schedule");
    expect(app.options.map((o) => o.env?.CLAUDE_CONFIG_DIR)).toEqual([app.dirs[0], ...app.dirs]);
    expect(app.requests).toHaveLength(0);
  },
);

test.serial("a dropped SDK stream mentioning a service error cannot replay the request", async () => {
  const app = profileRunner();
  let attempts = 0;
  profileScript = () => {
    attempts++;
    throw new Error("Stream disconnected during a 503 service unavailable response. private fixture");
  };
  await app.send("Check the backup");
  expect(attempts).toBe(1);
  expect(app.requests).toHaveLength(0);
  expect(app.bot().items.at(-1)?.kind).toBe("error");
});

test("Claude scripts run in the sandbox with or without his grant, which adds the internet and folders to write in", async () => {
  const jobs: Options[] = [];
  const denyRead = ["/Users/k/.chitti/secrets", "/Users/k/.ssh"];
  const harness = new ClaudeHarness(undefined, null, null, () => denyRead);
  profileScript = (options) => {
    jobs.push(options);
    return [{ type: "result", subtype: "success", session_id: "session" }];
  };
  try {
    const job = request(null, new AbortController().signal);
    onTestFinished(() => rmSync(job.cwd, { recursive: true, force: true }));
    await harness.run(job, () => {});
    await harness.run({ ...job, scripts: { internet: true, folders: ["/Users/k/dev/career-ops"] } }, () => {});
    await harness.run({ ...job, scripts: { internet: false, folders: ["/Users/k/dev/career-ops"] } }, () => {});
    const [closed, open, folderOnly] = jobs;
    expect(closed?.sandbox).toEqual({
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      network: { allowedDomains: [], strictAllowlist: true, allowLocalBinding: false },
      filesystem: { denyRead },
    });
    expect(closed?.additionalDirectories).toBeUndefined();
    expect(closed?.env?.NODE_USE_ENV_PROXY).toBeUndefined();
    expect(open?.sandbox).toEqual({
      enabled: true,
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      network: { allowedDomains: ["*"], allowLocalBinding: false },
      filesystem: { denyRead, allowWrite: ["/Users/k/dev/career-ops"] },
    });
    expect(open?.additionalDirectories).toEqual(["/Users/k/dev/career-ops"]);
    expect(open?.env?.NODE_USE_ENV_PROXY).toBe("1");
    expect(folderOnly?.sandbox?.network).toEqual({
      allowedDomains: [],
      strictAllowlist: true,
      allowLocalBinding: false,
    });
    expect(folderOnly?.env?.NODE_USE_ENV_PROXY).toBeUndefined();

    const context = { signal: job.signal, toolUseID: "job", requestId: "request" };
    const curl = { command: "curl -s https://example.com" };
    const offLimits = (path: string) => ({
      behavior: "deny" as const,
      message: `Not done: ${path} is off limits. Use a path in your own folder and carry on. If the job needs another folder, the manager can ask him for it with request_script_access.`,
    });
    for (const turn of [closed!, open!, folderOnly!]) {
      expect(await turn.canUseTool!("Bash", curl, context)).toEqual({ behavior: "allow", updatedInput: curl });
      expect(await turn.canUseTool!("Bash", { ...curl, dangerouslyDisableSandbox: true }, context)).toEqual({
        behavior: "deny",
        message:
          "Not run: scripts always run in the sandbox. Run the same command again without dangerouslyDisableSandbox.",
      });
      expect(
        await turn.canUseTool!(
          "Bash",
          { command: "cat ~/.ssh/id_ed25519" },
          { ...context, blockedPath: "/Users/k/.ssh" },
        ),
      ).toEqual(offLimits("/Users/k/.ssh"));
      const matchedAskRule = { source: "projectSettings", toolName: "Bash" };
      expect(await turn.canUseTool!("Bash", curl, { ...context, matchedAskRule })).toEqual({
        behavior: "deny",
        message:
          "Not done: Chitti doesn't allow this Bash call. Do this step with Chitti's account, browser or file tools and carry on. If none of them can do it, finish the rest of the job and say what's left.",
      });
      expect(await turn.canUseTool!("Write", { file_path: "/etc/hosts" }, context)).toEqual(offLimits("/etc/hosts"));
    }
  } finally {
    profileScript = undefined;
    await harness.close();
  }
});

test.serial(
  "the runner hands each manager turn the bot's script grant and drops a folder that no longer passes",
  async () => {
    for (const manager of ["opus", "astra"] as const) {
      const app = profileRunner(manager);
      app.grant({ internet: true, folders: ["/Users/nobody-here/dev/career-ops"] });
      await app.send("Scan the job boards");
      if (manager === "opus") {
        expect(app.options[0]?.sandbox?.network).toEqual({ allowedDomains: ["*"], allowLocalBinding: false });
        expect(app.options[0]?.sandbox?.filesystem?.allowWrite).toBeUndefined();
        expect(app.options[0]?.env?.NODE_USE_ENV_PROXY).toBe("1");
      } else expect(app.requests[0]?.scripts).toEqual({ internet: true, folders: [] });
    }
  },
);

const usedTool = {
  type: "assistant",
  message: { content: [{ type: "tool_use", name: "mcp__chitti__work" }] },
};
const passingFailures = [
  ["an overloaded service", "API Error: 529 Overloaded. private fixture", 529],
  ["a refused connection", "API Error: Connection refused (ECONNREFUSED)", null],
  ["a dropped connection", "API Error: Connection to the API was lost (ECONNRESET). private fixture", null],
] as const;
const passingFailure = (result: string, status: number | null) => [
  { type: "assistant", error: "server_error", message: { content: [{ type: "text", text: result }] } },
  {
    type: "result",
    subtype: "success",
    is_error: true,
    api_error_status: status,
    terminal_reason: "api_error",
    result,
    total_cost_usd: 0.3,
    num_turns: 1,
    usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  },
];

for (const [what, result, status] of passingFailures) {
  test.serial(`${what} in the middle of a job continues on the next login with a warning`, async () => {
    const app = profileRunner();
    app.responses.push([usedTool, ...passingFailure(result, status)]);
    await app.send("Archive the reports");
    expect(app.options.map((o) => o.env?.CLAUDE_CONFIG_DIR)).toEqual(app.dirs);
    expect(app.prompts[1]).toContain("Archive the reports");
    expect(app.prompts[1]).toContain("Do not repeat actions that already succeeded.");
    expect(app.bot().items.filter((item) => item.kind === "error")).toEqual([]);
    expect(JSON.stringify(app.bot().items)).not.toContain("private fixture");
  });

  test.serial(`${what} before a saved session did anything never counts as a received card answer`, async () => {
    const app = profileRunner();
    const job = request("saved", new AbortController().signal);
    onTestFinished(() => rmSync(job.cwd, { recursive: true, force: true }));
    const events: HarnessEvent[] = [];
    app.responses.push(passingFailure(result, status));
    const run = await app.claude.run({ ...job, answerId: "card:answer" }, (event) => events.push(event));
    expect(run).toMatchObject({ status: "failed", failure: "outage" });
    expect(events.filter((event) => event.type === "accepted")).toEqual([]);
  });
}
