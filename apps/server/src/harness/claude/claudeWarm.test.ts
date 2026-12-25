import { afterEach, expect, jest, mock, setSystemTime, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Options, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { COMPUTER_USE_SERVER } from "../codex/codexHome.logic.ts";
import type { HarnessEvent, TurnRequest } from "../harness.ts";

type Started = { options: Options; heard: string[]; over: boolean; die: () => void };
type Answer = { type: string } & Record<string, unknown>;

const started: Started[] = [];
let answers = (_text: string): Answer[] => [];
let costPerTurn = 0;
let saysIdle = true;

mock.module("@anthropic-ai/claude-agent-sdk", () => ({
  query: ({ prompt, options }: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => {
    const death = Promise.withResolvers<never>();
    death.promise.catch(() => {});
    const me: Started = {
      options,
      heard: [],
      over: false,
      die: () => death.reject(new Error("Claude Code process terminated by signal SIGKILL")),
    };
    started.push(me);
    options.abortController!.signal.addEventListener("abort", me.die);
    const session_id = options.resume ?? `session-${started.length}`;
    let total_cost_usd = 0;
    const talk = async function* () {
      const messages = prompt[Symbol.asyncIterator]();
      try {
        while (true) {
          const { value, done } = await Promise.race([messages.next(), death.promise]);
          if (done) return;
          const text = String(value.message.content);
          me.heard.push(text);
          yield { type: "system", subtype: "session_state_changed", state: "running", session_id };
          const said = answers(text);
          yield* said.filter(({ type }) => type !== "result");
          total_cost_usd += said.some(({ is_error }) => is_error) ? 0 : costPerTurn;
          yield {
            type: "result",
            subtype: "success",
            session_id,
            num_turns: 1,
            total_cost_usd,
            usage: { input_tokens: 0, output_tokens: 0 },
            user_message_uuids: [value.uuid],
            ...said.find(({ type }) => type === "result"),
          };
          if (saysIdle) yield { type: "system", subtype: "session_state_changed", state: "idle", session_id };
        }
      } finally {
        me.over = true;
      }
    };
    return Object.assign(talk(), {
      stopTask: async () => {},
      mcpServerStatus: async () => {},
      cancelAsyncMessage: async () => true,
    });
  },
}));

const { ClaudeHarness } = await import("./claudeHarness.ts");
const { KEPT_WARM, KEPT_WARM_MS } = await import("./claudeProcess.ts");

afterEach(() => {
  started.length = 0;
  answers = () => [];
  costPerTurn = 0;
  saysIdle = true;
  jest.useRealTimers();
  setSystemTime();
});

const cwd = () => mkdtempSync(join(tmpdir(), "chitti-warm-"));

function chat(harness = new ClaudeHarness(), folder = cwd()) {
  const base: TurnRequest = {
    session: null,
    cwd: folder,
    instructions: "Find him a job",
    text: "",
    images: [],
    tools: { url: "http://127.0.0.1:1/mcp", token: "first", agent: "manager", names: () => ["ask", "search"] },
    browser: null,
    keepWarm: true,
    signal: new AbortController().signal,
  };
  let session: string | null = null;
  return {
    harness,
    folder,
    async says(text: string, change: Partial<TurnRequest> = {}) {
      const events: HarnessEvent[] = [];
      const result = await harness.run({ ...base, session, text, ...change }, (event) => void events.push(event));
      session = result.session;
      return { ...result, events };
    },
  };
}

const heard = () => started.map((claude) => claude.heard);

const gate = () => {
  const asked: string[] = [];
  return {
    asked: () => {},
    forgetAsked: () => {},
    start: async (_id: string, tool: string) => asked.push(tool) > 0,
    refusal: () => "no",
    started: () => {},
    ended: () => {},
    ran: asked,
  };
};

const callTool = (claude: Started, tool: string) =>
  claude.options.hooks!.PreToolUse![0]!.hooks[0]!(
    { hook_event_name: "PreToolUse", tool_name: tool } as never,
    "call",
    {} as never,
  );

test("the next message in a chat goes to the Claude process that answered the last one", async () => {
  const jobs = chat();
  expect(await jobs.says("one")).toMatchObject({ session: "session-1", status: "completed" });
  expect(await jobs.says("two")).toMatchObject({ session: "session-1", status: "completed" });
  expect(heard()).toEqual([["one", "two"]]);
  await jobs.harness.close();
  expect(started[0]!.over).toBe(true);
});

test("a waiting process asks the gate of the turn that is open, and runs nothing between turns", async () => {
  const jobs = chat();
  const first = gate();
  const second = gate();
  await jobs.says("one", { calls: first });
  expect(await callTool(started[0]!, "Bash")).toMatchObject({ continue: false });
  const ask = { signal: new AbortController().signal } as never;
  expect(await started[0]!.options.canUseTool!("WebSearch", {}, ask)).toMatchObject({ behavior: "deny" });
  let ran: unknown;
  answers = () => {
    ran = callTool(started[0]!, "Write");
    return [];
  };
  await jobs.says("two", { calls: second });
  expect(await ran).toEqual({});
  expect([first.ran, second.ran]).toEqual([[], ["Write"]]);
  await jobs.harness.close();
});

const skill = (folder: string, text: string) => {
  mkdirSync(join(folder, ".claude", "skills", "apply"), { recursive: true });
  writeFileSync(join(folder, ".claude", "skills", "apply", "SKILL.md"), text);
  return {};
};
const projectSettings = (folder: string) => {
  writeFileSync(join(folder, ".claude", "settings.json"), "{}");
  return {};
};
const server = (change: Partial<TurnRequest["tools"]>) => ({
  tools: { url: "http://127.0.0.1:1/mcp", token: "first", agent: "manager", names: () => ["ask", "search"], ...change },
});

test.each<[string, (folder: string) => Partial<TurnRequest>]>([
  ["a folder he lets scripts write in", () => ({ scripts: { folders: ["/tmp/reports"], internet: false } })],
  ["script internet", () => ({ scripts: { folders: [], internet: true } })],
  ["the tool token", () => server({ token: "second" })],
  ["the tools on offer", () => server({ names: () => ["ask"] })],
  ["the instructions", () => ({ instructions: "Find him a flat" })],
  ["the effort", () => ({ effort: "low" })],
  ["a skill's text", (folder) => skill(folder, "new steps")],
  ["the project settings", (folder) => projectSettings(folder)],
])("a change in %s starts a new process, after the old one has ended", async (_, change) => {
  const jobs = chat();
  skill(jobs.folder, "old steps");
  await jobs.says("one");
  const changed = change(jobs.folder);
  await jobs.says("two", changed);
  expect(heard()).toEqual([["one"], ["two"]]);
  expect(started[0]!.over).toBe(true);
  expect(started[1]!.options.resume).toBe("session-1");
  await jobs.says("three", changed);
  expect(heard()).toEqual([["one"], ["two", "three"]]);
  await jobs.harness.close();
});

test("taking a folder back starts a process whose sandbox no longer has it", async () => {
  const jobs = chat();
  await jobs.says("one", { scripts: { folders: ["/tmp/reports"], internet: true } });
  await jobs.says("two");
  expect(started[0]!.options.sandbox).toMatchObject({ filesystem: { allowWrite: ["/tmp/reports"] } });
  expect(started[1]!.options.sandbox).toEqual({
    enabled: true,
    failIfUnavailable: true,
    autoAllowBashIfSandboxed: true,
    allowUnsandboxedCommands: false,
    network: { allowedDomains: [], strictAllowlist: true, allowLocalBinding: false },
    filesystem: { denyRead: [] },
  });
  await jobs.harness.close();
});

test("a new day and a new secret to protect each start a new process", async () => {
  const secrets = ["/secrets/a"];
  const jobs = chat(
    new ClaudeHarness(
      () => {},
      null,
      null,
      () => secrets,
    ),
  );
  setSystemTime(new Date("2026-12-24T23:50:00"));
  await jobs.says("one");
  setSystemTime(new Date("2026-12-25T00:01:00"));
  await jobs.says("two");
  secrets.push("/secrets/b");
  await jobs.says("three");
  expect(heard()).toEqual([["one"], ["two"], ["three"]]);
  await jobs.harness.close();
});

test("a process that died while it waited costs him nothing: a new one answers", async () => {
  const jobs = chat();
  await jobs.says("one");
  started[0]!.die();
  await Bun.sleep(1);
  expect(await jobs.says("two")).toMatchObject({ session: "session-1", status: "completed" });
  started[1]!.die();
  expect(await jobs.says("three")).toMatchObject({ session: "session-1", status: "completed" });
  expect(heard()).toEqual([["one"], ["two"], ["three"]]);
  await jobs.harness.close();
});

test("a turn he stopped, one with a command still running, one that used the Mac and a helper's all end their process", async () => {
  const endsAfter = async (change: Partial<TurnRequest>, answer: Answer[]) => {
    const jobs = chat();
    answers = () => answer;
    await jobs.says("one", change);
    await Bun.sleep(1);
    return started.at(-1)!.over;
  };
  const used = (name: string) => ({
    type: "assistant",
    parent_tool_use_id: null,
    message: { content: [{ type: "tool_use", id: "t", name, input: {} }] },
  });
  expect(await endsAfter({}, [used(`mcp__${COMPUTER_USE_SERVER}__click`)])).toBe(true);
  expect(
    await endsAfter({}, [{ type: "system", subtype: "background_tasks_changed", tasks: [{ task_id: "build" }] }]),
  ).toBe(true);
  expect(await endsAfter({}, [{ type: "result", terminal_reason: "hook_stopped" }])).toBe(true);
  expect(await endsAfter({}, [{ type: "result", terminal_reason: "aborted_tools" }])).toBe(true);
  expect(await endsAfter({ keepWarm: false }, [])).toBe(true);
});

test(`${KEPT_WARM} chats wait at most, each for ${KEPT_WARM_MS / 60_000} minutes`, async () => {
  jest.useFakeTimers();
  const harness = new ClaudeHarness();
  const chats = Array.from({ length: KEPT_WARM + 1 }, () => chat(harness));
  for (const one of chats) await one.says("hello");
  for (let i = 0; i < 20; i++) await Promise.resolve();
  expect(started.map(({ over }) => over)).toEqual([true, false, false]);
  jest.advanceTimersByTime(KEPT_WARM_MS - 1);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  expect(started.map(({ over }) => over)).toEqual([true, false, false]);
  jest.advanceTimersByTime(1);
  for (let i = 0; i < 20; i++) await Promise.resolve();
  expect(started.map(({ over }) => over)).toEqual([true, true, true]);
});

test("a refusal on a waiting process isn't counted as work begun because of what earlier turns cost", async () => {
  const jobs = chat();
  costPerTurn = 0.4;
  await jobs.says("one");
  answers = () => [
    { type: "assistant", parent_tool_use_id: null, error: "authentication_failed", message: { content: [] } },
    { type: "result", is_error: true, result: "Please run /login" },
  ];
  const refused = await jobs.says("two", { answerId: "card:1" });
  expect(refused).toMatchObject({ status: "failed", failure: "login" });
  expect(refused.events.filter(({ type }) => type === "accepted")).toEqual([]);
  expect(heard().map((texts) => texts.length)).toEqual([2]);
});

test("a Claude that never says it is idle is ended two seconds after its answer, and the turn with it", async () => {
  jest.useFakeTimers();
  saysIdle = false;
  const jobs = chat();
  const turn = jobs.says("one");
  for (let i = 0; i < 50; i++) await Promise.resolve();
  expect(started[0]!.over).toBe(false);
  jest.advanceTimersByTime(2_000);
  expect(await turn).toMatchObject({ session: "session-1", status: "completed" });
  expect(started[0]!.over).toBe(true);
});
