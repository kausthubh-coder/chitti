import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import {
  type HookInput,
  query,
  type SDKAssistantMessageError,
  type SDKMessage,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { limitEndsAt, UNCONFIRMED_TURN } from "../../bots/crew.logic.ts";
import { FULL_SHARE, WORKING_WINDOW_TOKENS } from "../../bots/session.logic.ts";
import { MESSAGE_CAME } from "../../tools/runContext.ts";
import { browserServer, computerServer, withScreenLease } from "../browserUse.logic.ts";
import { COMPUTER_USE_SERVER } from "../codex/codexHome.logic.ts";
import {
  type Account,
  answerInput,
  type Harness,
  type HarnessEvent,
  type Limits,
  TOOL_WAIT_MS,
  type TurnRequest,
  type TurnResult,
} from "../harness.ts";
import { BROWSER_TOOL_SERVER, CHITTI_TOOL_SERVER, claudeToolStep } from "../steps.logic.ts";
import { BrowserScripts } from "./browserScripts.ts";
import {
  CLAUDE_ERRORS,
  type ClaudeFailure,
  claudeFailure,
  resultFailure,
  TURN_FAILURES,
} from "./claudeFailure.logic.ts";
import { instructionFiles } from "./claudeIsolation.logic.ts";
import { fromUsage, withTurnLimit } from "./claudeLimits.logic.ts";
import { claudeEnvironment, readClaudeLogin, signInToClaude, WINDOW_LABELS } from "./claudeLogin.ts";
import { ClaudeProcess, type Launch, WarmProcesses } from "./claudeProcess.ts";
import { claudeSandbox, toolRefusal } from "./scriptSandbox.logic.ts";

export const CLAUDE_EFFORT = "xhigh";
const QUICK_MODEL = "haiku";
const MODEL_FAMILY = "opus";
const STATUS_MS = 5 * 60_000;

export function botSkills(cwd: string): string[] {
  const dir = join(cwd, ".claude", "skills");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => existsSync(join(dir, name, "SKILL.md")))
    .sort();
}

function readAtStart({ cwd, tools }: TurnRequest): Launch["readAtStart"] {
  const files = [
    join(cwd, ".claude", "settings.json"),
    ...botSkills(cwd).map((name) => join(cwd, ".claude", "skills", name, "SKILL.md")),
  ];
  return {
    day: new Date().toDateString(),
    toolNames: tools.names?.() ?? [],
    files: Object.fromEntries(files.map((file) => [file, existsSync(file) ? readFileSync(file, "utf8") : null])),
  };
}

const IMAGE_TYPES: Record<string, "image/png" | "image/jpeg" | "image/gif" | "image/webp"> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};
export const MAX_IMAGE_BYTES = 3_750_000;
export const MAX_IMAGE_SIDE = 7_999;
const SHRUNK_SIDE = 2_048;

type ImageBlock = {
  type: "image";
  source: { type: "base64"; media_type: (typeof IMAGE_TYPES)[string]; data: string };
};
type UserContent = string | (ImageBlock | { type: "text"; text: string })[];

async function sips(args: string[]) {
  if (!Bun.which("sips")) return null;
  const proc = Bun.spawn(["sips", ...args], { stdout: "pipe", stderr: "ignore" });
  const out = await new Response(proc.stdout).text();
  return (await proc.exited) === 0 ? out : null;
}

async function imageBlock(path: string): Promise<ImageBlock | null> {
  const mediaType = IMAGE_TYPES[extname(path).toLowerCase()];
  const file = Bun.file(path);
  if (!mediaType || !(await file.exists())) return null;
  const sides = (await sips(["-g", "pixelWidth", "-g", "pixelHeight", path])) ?? "";
  const longest = Math.max(0, ...[...sides.matchAll(/pixel(?:Width|Height): (\d+)/g)].map((m) => Number(m[1])));
  if (file.size <= MAX_IMAGE_BYTES && longest <= MAX_IMAGE_SIDE)
    return {
      type: "image",
      source: { type: "base64", media_type: mediaType, data: Buffer.from(await file.arrayBuffer()).toString("base64") },
    };
  const dir = mkdtempSync(join(tmpdir(), "chitti-image-"));
  try {
    const out = join(dir, "image.jpg");
    if ((await sips(["-Z", String(SHRUNK_SIDE), "-s", "format", "jpeg", path, "--out", out])) === null) return null;
    const data = Buffer.from(await Bun.file(out).arrayBuffer()).toString("base64");
    return { type: "image", source: { type: "base64", media_type: "image/jpeg", data } };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function userContent(text: string, images: string[]): Promise<UserContent> {
  if (!images.length) return text;
  const blocks = (await Promise.all(images.map(imageBlock))).filter((b) => b !== null);
  return [...blocks, { type: "text", text }];
}

function afterCompaction({ openWork, browser }: TurnRequest) {
  const lines = openWork?.() ?? [];
  const notes = [
    ...(lines.length ? [`Still open right now, from Chitti's records:\n${lines.join("\n")}`] : []),
    ...(browser ? ["`await cua.rewriteDocumentation()` in chitti_chrome prints its API again."] : []),
  ];
  if (!notes.length) return {};
  return { hookSpecificOutput: { hookEventName: "SessionStart" as const, additionalContext: notes.join("\n\n") } };
}

async function beforeCall(
  calls: TurnRequest["calls"],
  input: HookInput,
  id: string | undefined,
  takeBackUnread: () => Promise<unknown>,
) {
  if (!calls || !id || input.hook_event_name !== "PreToolUse" || (await calls.start(id, input.tool_name))) return {};
  await takeBackUnread();
  const reason = calls.refusal();
  return {
    continue: false,
    stopReason: reason,
    hookSpecificOutput: {
      hookEventName: "PreToolUse" as const,
      permissionDecision: "deny" as const,
      permissionDecisionReason: reason,
    },
  };
}

class Inbox implements AsyncIterable<SDKUserMessage> {
  private queue: SDKUserMessage[] = [];
  private wake: (() => void) | null = null;
  private closed = false;
  private full = false;
  steered = false;
  dispatched = false;
  pushed = 0;
  readonly unanswered = new Set<string>();
  readonly unread = new Map<string, string | undefined>();

  constructor(private readonly sent: () => void) {}

  push(content: UserContent, during?: { id?: string }) {
    if (this.closed || this.full) return false;
    this.pushed++;
    const uuid = crypto.randomUUID();
    this.unanswered.add(uuid);
    if (during) {
      this.steered = true;
      this.unread.set(uuid, during.id);
    }
    this.queue.push({
      type: "user",
      uuid,
      message: { role: "user", content },
      parent_tool_use_id: null,
      ...(during ? { priority: "next" } : {}),
    });
    this.wake?.();
    return true;
  }

  takeBack(): string[] {
    this.full = true;
    this.queue = [];
    for (const uuid of this.unread.keys()) this.unanswered.delete(uuid);
    return [...this.unread.keys()];
  }

  close() {
    this.closed = true;
    this.wake?.();
  }

  async *[Symbol.asyncIterator]() {
    while (true) {
      const next = this.queue.shift();
      if (next) {
        this.dispatched = true;
        yield next;
        if (this.unread.has(next.uuid!)) this.sent();
        continue;
      }
      if (this.closed) return;
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
      this.wake = null;
    }
  }
}

export class ClaudeHarness implements Harness {
  readonly name = "claude" as const;
  private inboxes = new Map<string, Inbox>();
  private readonly warm = new WarmProcesses();
  private readonly browserScripts = new BrowserScripts();
  private contextWindow: number | null = null;
  private lastLimits: Limits | null = null;
  private status: { at: number; account: Promise<Account | null> } | null = null;

  constructor(
    private readonly log: (line: string) => void = () => {},
    private readonly cuaRepl: Record<string, unknown> | null = null,
    private readonly folder: string | null = null,
    private readonly denyRead: () => readonly string[] = () => [],
  ) {}

  get computerUse() {
    return !!this.cuaRepl && !!computerServer(this.cuaRepl);
  }

  async quick({ instructions, text, signal }: { instructions: string; text: string; signal: AbortSignal }) {
    const abortController = new AbortController();
    const abort = () => abortController.abort();
    if (signal.aborted) abort();
    signal.addEventListener("abort", abort, { once: true });
    try {
      const run = query({
        prompt: text,
        options: {
          model: QUICK_MODEL,
          tools: [],
          maxTurns: 1,
          cwd: tmpdir(),
          abortController,
          persistSession: false,
          settingSources: [],
          strictMcpConfig: true,
          systemPrompt: instructions,
          env: claudeEnvironment(this.folder),
        },
      });
      for await (const message of run)
        if (message.type === "result" && message.subtype === "success" && !message.is_error) return message.result;
      throw new Error("Claude gave no answer.");
    } finally {
      signal.removeEventListener("abort", abort);
    }
  }

  async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    let claude: ClaudeProcess | undefined;
    const inbox = new Inbox(async () => {
      await claude?.run.mcpServerStatus().catch(() => {});
      if (inbox.unread.size) request.tools.endWaits?.(MESSAGE_CAME);
    });
    const markRead = (uuids: readonly string[]) => {
      for (const uuid of uuids) {
        const id = inbox.unread.get(uuid);
        if (inbox.unread.delete(uuid) && id) emit({ type: "read", id });
      }
      if (!inbox.unread.size) request.tools.endWaits?.(null);
    };
    const content = await userContent(answerInput(request), request.images);
    if (request.signal.aborted) return { session: request.session ?? "", status: "interrupted", error: null };
    inbox.push(content);
    if (request.session) this.inboxes.set(request.session, inbox);
    const takeBackUnread = () =>
      Promise.allSettled(inbox.takeBack().map((uuid) => claude?.run.cancelAsyncMessage(uuid)));
    const abort = () => {
      void takeBackUnread();
      claude?.kill();
    };
    request.signal.addEventListener("abort", abort, { once: true });
    let session = request.session ?? "";
    const blocks = new Map<string, string>();
    const browsing = new Set<string>();
    const usage = { lastUsed: 0 };
    let started = false;
    const markStarted = () => {
      if (started) return;
      started = true;
      if (request.answerId) emit({ type: "accepted" });
    };
    let hint: SDKAssistantMessageError | undefined;
    let startupFailure: ClaudeFailure | null = null;
    let failure: ClaudeFailure | null = null;
    let status: TurnResult["status"] = "failed";
    const isHelper = request.tools.agent !== "manager";
    let stillRunning: string[] = [];
    let reported = false;
    let idle = false;
    let usedMac = false;
    let warm = false;
    let heard = false;
    let staying = false;
    let stayed = false;

    const computer = request.computer && this.cuaRepl ? computerServer(this.cuaRepl) : null;
    const pinned = request.browser && this.cuaRepl ? browserServer(this.cuaRepl, request.browser.socket) : null;
    const leased = pinned && withScreenLease(pinned, request.tools, "browser");
    const browser = this.browserScripts.take(
      request.session,
      leased && { ...leased, cwd: request.cwd, env: { ...claudeEnvironment(this.folder), ...leased.env } },
    );

    try {
      const launch: Launch = {
        options: {
          model: MODEL_FAMILY,
          tools: ["Read", "Glob", "Grep", "Write", "Edit", "Bash", "Skill", "ToolSearch", "WebSearch"],
          effort: request.effort ?? CLAUDE_EFFORT,
          cwd: request.cwd,
          includePartialMessages: true,
          permissionMode: "acceptEdits",
          allowedTools: [],
          disallowedTools: [BROWSER_TOOL_SERVER, COMPUTER_USE_SERVER].map((server) => `mcp__${server}__turn_ended`),
          sandbox: claudeSandbox(request.scripts, this.denyRead()),
          ...(request.scripts?.folders.length ? { additionalDirectories: [...request.scripts.folders] } : {}),
          settingSources: ["project"],
          settings: {
            autoCompactWindow: WORKING_WINDOW_TOKENS,
            claudeMdExcludes: [
              ...instructionFiles(request.cwd),
              ...(this.folder ? [join(this.folder, "CLAUDE.md"), join(this.folder, "rules", "**")] : []),
            ],
          },
          skills: botSkills(request.cwd),
          strictMcpConfig: true,
          systemPrompt: { type: "preset", preset: "claude_code", append: request.instructions, snapshot: true },
          mcpServers: {
            [CHITTI_TOOL_SERVER]: {
              type: "http",
              url: request.tools.url,
              headers: { Authorization: `Bearer ${request.tools.token}` },
              timeout: TOOL_WAIT_MS,
            },
            ...(computer
              ? {
                  [COMPUTER_USE_SERVER]: {
                    type: "stdio" as const,
                    ...withScreenLease(computer, request.tools, "computer"),
                  },
                }
              : {}),
          },
          env: {
            ...claudeEnvironment(this.folder),
            CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: "1",
            MCP_TIMEOUT: "120000",
            CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: String(FULL_SHARE * 100),
            CLAUDE_CODE_STARTUP_FAILURE_RESULTS: "1",
            CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1",
            ...(request.scripts?.internet ? { NODE_USE_ENV_PROXY: "1" } : {}),
          },
        },
        readAtStart: readAtStart(request),
      };
      const kept = await this.warm.take(request.session, launch, browser);
      if (request.signal.aborted) {
        kept?.kill();
        void kept?.stop();
        return { session, status: "interrupted", error: null };
      }
      warm = !!kept;
      claude = kept ?? new ClaudeProcess(launch, browser, request.session);
      const { run } = claude;
      claude.begin({
        input: inbox,
        canUseTool: async (name, input, context) => {
          const registered = [CHITTI_TOOL_SERVER, browser && BROWSER_TOOL_SERVER, computer && COMPUTER_USE_SERVER];
          if (
            !context.signal.aborted &&
            !context.blockedPath &&
            !context.matchedAskRule &&
            (name === "WebSearch" ||
              (name === "Bash" && !input.dangerouslyDisableSandbox) ||
              registered.some(
                (server) =>
                  server &&
                  name.startsWith(`mcp__${server}__`) &&
                  (!context.mcpServer || context.mcpServer.name === server),
              ))
          )
            return { behavior: "allow", updatedInput: input };
          return { behavior: "deny", message: toolRefusal(name, input, context.blockedPath) };
        },
        afterCompaction: () => afterCompaction(request),
        beforeCall: (input, id) => beforeCall(request.calls, input, id, takeBackUnread),
        stderr: (line) => {
          if (started) return;
          const problem = claudeFailure(line);
          if (problem === "login" || problem === "session") startupFailure = problem;
        },
      });

      const finish = async (mayStay = false) => {
        if (isHelper) {
          reported = true;
          await Promise.all(
            stillRunning.map((task) =>
              run
                .stopTask(task)
                .catch((error: unknown) => this.log(`Couldn't stop a finished helper's command: ${error}`)),
            ),
          );
        }
        if (
          mayStay &&
          request.keepWarm &&
          status === "completed" &&
          !inbox.unanswered.size &&
          !inbox.unread.size &&
          !stillRunning.length &&
          !usedMac
        ) {
          staying = true;
          idle = false;
          claude?.expectAnotherTurn();
        }
        inbox.close();
      };
      const finishIfNothingFollows = async () => {
        let pushed: number;
        do {
          pushed = inbox.pushed;
          await Bun.sleep(0);
          await run.mcpServerStatus().catch(() => {});
          await Bun.sleep(0);
          if (!idle || !inbox.unanswered.size) return;
        } while (pushed !== inbox.pushed);
        this.log(`Claude went idle with ${inbox.unanswered.size} messages it never matched to a result`);
        await finish();
      };

      for await (const message of claude.messages()) {
        heard = true;
        if (reported) continue;
        const m = message as Record<string, unknown> & SDKMessage;
        if (m.session_id && m.session_id !== session) {
          session = m.session_id;
          if (!request.session || session !== request.session) emit({ type: "session", session });
          if (!this.inboxes.has(session)) this.inboxes.set(session, inbox);
        }
        if ("user_message_uuids" in m) markRead((m.user_message_uuids as string[] | undefined) ?? []);
        if (m.type === "assistant") {
          hint = m.error;
          if (!m.error || m.message.content.some((block) => block.type === "tool_use")) markStarted();
        }
        if (
          m.type === "stream_event" ||
          m.type === "tool_progress" ||
          m.type === "tool_use_summary" ||
          (m.type === "system" && m.subtype === "task_started")
        )
          markStarted();
        if (m.type === "stream_event") this.onStream(m as never, blocks, usage, emit, request.calls);
        else if (m.type === "assistant") {
          usedMac ||= m.message.content.some(
            (block) => block.type === "tool_use" && block.name.startsWith(`mcp__${COMPUTER_USE_SERVER}__`),
          );
          this.onAssistant(m as never, emit, browsing);
        } else if (m.type === "user" && Array.isArray(m.message.content)) {
          for (const block of m.message.content) {
            if (block.type === "tool_result") {
              markStarted();
              request.calls?.ended(block.tool_use_id);
            }
            if (block.type === "tool_result" && browsing.delete(block.tool_use_id) && !block.is_error)
              emit({ type: "browser.step.finished", itemId: block.tool_use_id });
          }
        } else if (m.type === "rate_limit_event") {
          const info = m.rate_limit_info;
          const blocked = info.status === "rejected";
          if (blocked) hint = "rate_limit";
          const resetsAt = info.resetsAt ? info.resetsAt * 1000 : null;
          const id = info.rateLimitType;
          this.lastLimits = withTurnLimit(
            this.lastLimits,
            Date.now(),
            blocked,
            resetsAt,
            id && WINDOW_LABELS[id]
              ? {
                  id,
                  label: WINDOW_LABELS[id]!,
                  usedPercent: Math.round((info.utilization ?? 0) * 100),
                  resetsAt,
                }
              : undefined,
          );
          emit({ type: "limits", limits: this.lastLimits });
        } else if (m.type === "system" && m.subtype === "compact_boundary") {
          const meta = (m as { compact_metadata?: { trigger?: string; pre_tokens?: number; post_tokens?: number } })
            .compact_metadata;
          this.log(`Claude compacted the session from ${meta?.pre_tokens} to ${meta?.post_tokens ?? "?"} tokens`);
          emit({
            type: "step",
            itemId: `compact:${m.uuid}`,
            step: { kind: "think", title: "Tidied its notes to free up memory" },
          });
        } else if (m.type === "system" && m.subtype === "background_tasks_changed") {
          stillRunning = m.tasks.map((task) => task.task_id);
        } else if (m.type === "system" && m.subtype === "session_state_changed") {
          idle = m.state === "idle";
          if (idle && staying) {
            stayed = true;
            break;
          }
          if (idle && inbox.unanswered.size) void finishIfNothingFollows();
        } else if (m.type === "result") {
          failure = resultFailure(m, hint);
          const resumedRejection =
            request.session &&
            m.num_turns === 1 &&
            m.usage?.input_tokens === 0 &&
            m.usage?.output_tokens === 0 &&
            (failure === "login" || failure === "model" || failure === "quota" || failure === "outage");
          if (
            (m.total_cost_usd > claude.spentUsd && !resumedRejection) ||
            m.num_turns > 1 ||
            m.permission_denials?.length > 0 ||
            m.usage?.output_tokens > 0 ||
            m.usage?.input_tokens > 0 ||
            (m.usage?.cache_creation_input_tokens ?? 0) > 0 ||
            (m.usage?.cache_read_input_tokens ?? 0) > 0
          )
            markStarted();
          claude.spentUsd = m.total_cost_usd ?? 0;
          const models = m.modelUsage ?? {};
          this.contextWindow =
            (Object.entries(models).find(([name]) => name.includes(MODEL_FAMILY))?.[1] ?? Object.values(models)[0])
              ?.contextWindow || this.contextWindow;
          if (usage.lastUsed) emit({ type: "context", usedTokens: usage.lastUsed, windowTokens: this.contextWindow });
          if (m.terminal_reason === "aborted_tools" || m.terminal_reason === "aborted_streaming")
            status = "interrupted";
          else status = failure ? "failed" : "completed";
          if (status === "completed") markStarted();
          for (const uuid of m.user_message_uuids ?? []) inbox.unanswered.delete(uuid);
          const parked = m.terminal_reason === "hook_stopped";
          if (!inbox.unanswered.size || failure || parked) await finish(!parked);
        }
      }
    } catch (caught) {
      if (request.signal.aborted) status = "interrupted";
      else if (status === "failed" && !failure) {
        failure = claudeFailure(caught instanceof Error ? caught.message : String(caught), null, hint);
        if (failure === "failed" && startupFailure) failure = startupFailure;
      }
    } finally {
      inbox.close();
      request.tools.endWaits?.(null);
      this.inboxes.delete(session);
      if (request.session) this.inboxes.delete(request.session);
      if (browser) this.browserScripts.keep(session, browser);
      if (stayed && !request.signal.aborted) this.warm.keep(session, claude!);
      else void claude?.stop();
      request.signal.removeEventListener("abort", abort);
    }
    if (warm && !heard && !inbox.steered && !request.signal.aborted) {
      this.log("The waiting Claude process was gone, so the turn starts a new one");
      return this.run(request, emit);
    }
    if (request.signal.aborted) status = "interrupted";
    if (status !== "failed") return { session, status, error: null };
    failure ??= startupFailure ?? claudeFailure("", null, hint);
    const unconfirmed = inbox.dispatched && failure === "failed";
    if ((started || inbox.steered || unconfirmed) && !request.answerId) emit({ type: "accepted" });
    if (failure === "login") this.status = null;
    if (failure === "quota" && limitEndsAt(this.lastLimits, Date.now()) === null) {
      this.lastLimits = withTurnLimit(this.lastLimits, Date.now(), true, null);
      emit({ type: "limits", limits: this.lastLimits });
    }
    if (unconfirmed) return { session, status, error: UNCONFIRMED_TURN, failure: "unconfirmed" };
    return { session, status, error: CLAUDE_ERRORS[failure], failure: TURN_FAILURES[failure] };
  }

  async steer(session: string, text: string, images: string[], id?: string) {
    const inbox = this.inboxes.get(session);
    return inbox ? inbox.push(await userContent(text, images), { id }) : false;
  }

  account(): Promise<Account | null> {
    if (!this.status || Date.now() - this.status.at >= STATUS_MS)
      this.status = {
        at: Date.now(),
        account: readClaudeLogin(this.folder).then(
          ({ account, windows }) => {
            if (windows) this.lastLimits = fromUsage(windows, Date.now());
            return account;
          },
          (error: unknown) => {
            this.log(`Couldn't read the Claude login: ${error instanceof Error ? error.message : error}`);
            return null;
          },
        ),
      };
    return this.status.account;
  }

  async limits(): Promise<Limits | null> {
    await this.account();
    return this.lastLimits;
  }

  async signIn() {
    const signIn = await signInToClaude(this.folder);
    signIn.done.then(
      () => {
        this.status = null;
        this.lastLimits = null;
        void this.warm.close();
      },
      () => {},
    );
    return signIn;
  }

  async close() {
    await this.warm.close();
    this.browserScripts.close();
  }

  private onStream(
    m: {
      event: {
        type: string;
        index?: number;
        message?: { id: string; usage?: Record<string, number> };
        content_block?: { type: string; id?: string };
        delta?: { type: string; text?: string };
      };
    },
    blocks: Map<string, string>,
    usage: { lastUsed: number },
    emit: (event: HarnessEvent) => void,
    calls: TurnRequest["calls"],
  ) {
    const e = m.event;
    if (e.type === "message_start" && e.message) {
      blocks.set("current", e.message.id);
      calls?.forgetAsked();
      const u = e.message.usage ?? {};
      const used = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      if (used) usage.lastUsed = used;
      return;
    }
    const itemId = `${blocks.get("current")}:${e.index}`;
    if (e.type === "content_block_start" && e.content_block?.type === "tool_use") calls?.asked(e.content_block.id!);
    if (e.type === "content_block_start" && e.content_block?.type === "text") blocks.set(itemId, "");
    else if (e.type === "content_block_delta" && e.delta?.type === "text_delta" && blocks.has(itemId)) {
      const text = (blocks.get(itemId) ?? "") + (e.delta.text ?? "");
      blocks.set(itemId, text);
      emit({ type: "text", itemId, text, done: false });
    } else if (e.type === "content_block_stop" && blocks.has(itemId)) {
      const text = blocks.get(itemId) ?? "";
      blocks.delete(itemId);
      if (text.trim()) emit({ type: "text", itemId, text, done: true });
    }
  }

  private onAssistant(
    m: {
      parent_tool_use_id: string | null;
      message: { content: { type: string; id?: string; name?: string; input?: unknown }[] };
    },
    emit: (event: HarnessEvent) => void,
    browsing: Set<string>,
  ) {
    if (m.parent_tool_use_id) return;
    for (const block of m.message.content) {
      if (block.type !== "tool_use" || !block.name) continue;
      const step = claudeToolStep(block.name, (block.input ?? {}) as Record<string, unknown>);
      if (!step) continue;
      const itemId = block.id ?? block.name;
      if (block.name.startsWith(`mcp__${BROWSER_TOOL_SERVER}__`)) {
        browsing.add(itemId);
        emit({ type: "step", itemId, step, browserPending: true });
      } else emit({ type: "step", itemId, step });
    }
  }
}
