import {
  type HookInput,
  type McpSdkServerConfigWithInstance,
  type Options,
  type Query,
  query,
  type SDKMessage,
  type SDKUserMessage,
  type SyncHookJSONOutput,
} from "@anthropic-ai/claude-agent-sdk";
import { TOOL_WAIT_MS } from "../harness.ts";
import { BROWSER_TOOL_SERVER } from "../steps.logic.ts";
import type { BrowserScript } from "./browserScripts.ts";

export const KEPT_WARM_MS = 10 * 60_000;
export const KEPT_WARM = 2;
const SETTLE_MS = 2_000;
const EXIT_MS = 3_000;

export type Launch = {
  options: Omit<Options, "abortController" | "canUseTool" | "hooks" | "resume" | "stderr">;
  readAtStart: { day: string; toolNames: readonly string[]; files: Record<string, string | null> };
};

export type ClaudeTurn = {
  input: AsyncIterable<SDKUserMessage>;
  canUseTool: NonNullable<Options["canUseTool"]>;
  afterCompaction: () => SyncHookJSONOutput;
  beforeCall: (input: HookInput, id: string | undefined) => Promise<SyncHookJSONOutput>;
  stderr: (line: string) => void;
};

type ClaudeRun = Query & { cancelAsyncMessage(uuid: string): Promise<boolean> };

const NO_TURN = "Not run: Chitti has no turn open for this call.";
const WORKING = ["assistant", "user", "stream_event", "result"];

const worksAlone = (message: SDKMessage) =>
  WORKING.includes(message.type) ||
  (message.type === "system" && message.subtype === "session_state_changed" && message.state !== "idle");

export class ClaudeProcess {
  readonly run: ClaudeRun;
  spentUsd = 0;
  private turn: ClaudeTurn | null = null;
  private nextTurn = Promise.withResolvers<ClaudeTurn | null>();
  private nextMessage: Promise<IteratorResult<SDKMessage, void>> | null = null;
  private stopped: Promise<void> | null = null;
  private settling: Timer | undefined;
  private readonly killer = new AbortController();

  constructor(
    private readonly launch: Launch,
    private readonly browser: BrowserScript | null,
    resume: string | null,
  ) {
    const { mcpServers, ...options } = launch.options;
    this.run = query({
      prompt: this.input(),
      options: {
        ...options,
        ...(resume ? { resume } : {}),
        abortController: this.killer,
        canUseTool: async (...call) =>
          this.turn ? this.turn.canUseTool(...call) : { behavior: "deny", message: NO_TURN },
        hooks: {
          SessionStart: [{ matcher: "compact", hooks: [async () => this.turn?.afterCompaction() ?? {}] }],
          PreToolUse: [
            {
              timeout: TOOL_WAIT_MS / 1000,
              hooks: [
                async (input, id) => this.turn?.beforeCall(input, id) ?? { continue: false, stopReason: NO_TURN },
              ],
            },
          ],
        },
        mcpServers: {
          ...mcpServers,
          ...(browser
            ? {
                [BROWSER_TOOL_SERVER]: {
                  type: "sdk" as const,
                  name: BROWSER_TOOL_SERVER,
                  instance: browser as unknown as McpSdkServerConfigWithInstance["instance"],
                  timeout: TOOL_WAIT_MS,
                },
              }
            : {}),
        },
        stderr: (line) => this.turn?.stderr(line),
      },
    }) as ClaudeRun;
  }

  fits(launch: Launch, browser: BrowserScript | null) {
    return !this.stopped && this.browser === browser && Bun.deepEquals(this.launch, launch, true);
  }

  begin(turn: ClaudeTurn) {
    this.turn = turn;
    this.browser?.beginTurn();
    this.nextTurn.resolve(turn);
  }

  expectAnotherTurn() {
    this.nextTurn = Promise.withResolvers();
    this.settling = setTimeout(() => this.nextTurn.resolve(null), SETTLE_MS);
  }

  async *messages(): AsyncGenerator<SDKMessage, void> {
    while (true) {
      this.nextMessage ??= this.run.next();
      const { done, value } = await this.nextMessage;
      this.nextMessage = null;
      if (done) return;
      yield value;
    }
  }

  async rest(gone: () => void) {
    clearTimeout(this.settling);
    this.turn = null;
    while (true) {
      this.nextMessage ??= this.run.next();
      const message = await this.nextMessage.catch(() => null);
      if (this.turn || this.stopped) return;
      this.nextMessage = null;
      if (message && !message.done && !worksAlone(message.value)) continue;
      return gone();
    }
  }

  stop() {
    this.stopped ??= this.exit();
    return this.stopped;
  }

  kill() {
    this.killer.abort();
  }

  private async exit() {
    const late = setTimeout(() => this.kill(), EXIT_MS);
    this.nextTurn.resolve(null);
    try {
      for await (const _ of this.messages());
    } catch {
    } finally {
      clearTimeout(late);
    }
  }

  private async *input() {
    while (true) {
      const { nextTurn } = this;
      const turn = await nextTurn.promise;
      if (!turn) return;
      yield* turn.input;
      if (this.nextTurn === nextTurn) return;
    }
  }
}

export class WarmProcesses {
  private readonly resting = new Map<string, { process: ClaudeProcess; timer: Timer }>();

  async take(session: string | null, launch: Launch, browser: BrowserScript | null) {
    const kept = session ? this.resting.get(session) : undefined;
    if (!kept) return null;
    if (!kept.process.fits(launch, browser)) {
      await this.drop(session!);
      return null;
    }
    clearTimeout(kept.timer);
    this.resting.delete(session!);
    return kept.process;
  }

  keep(session: string, process: ClaudeProcess) {
    const timer = setTimeout(() => void this.drop(session), KEPT_WARM_MS);
    this.resting.set(session, { process, timer });
    void process.rest(() => void this.drop(session));
    for (const older of [...this.resting.keys()].slice(0, -KEPT_WARM)) void this.drop(older);
  }

  async close() {
    for (const { process } of this.resting.values()) process.kill();
    await Promise.all([...this.resting.keys()].map((session) => this.drop(session)));
  }

  private async drop(session: string) {
    const kept = this.resting.get(session);
    if (!kept) return;
    clearTimeout(kept.timer);
    await kept.process.stop();
    if (this.resting.get(session) === kept) this.resting.delete(session);
  }
}
