import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { query, type SDKMessage, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { LIMIT_ERROR, limitEndsAt } from "../../bots/crew.logic.ts";
import { browserServer, computerServer, withScreenLease } from "../browserUse.logic.ts";
import { COMPUTER_USE_SERVER } from "../codex/codexHome.logic.ts";
import type { Harness, HarnessEvent, Limits, TurnRequest, TurnResult } from "../harness.ts";
import { answerInput } from "../harness.ts";
import { BROWSER_TOOL_SERVER, CHITTI_TOOL_SERVER, claudeToolStep } from "../steps.logic.ts";
import { parentInstructionFiles } from "./claudeIsolation.logic.ts";
import { ClaudeProfile, claudeLimits } from "./claudeProfiles.ts";

export const CLAUDE_EFFORT = "xhigh";
export const CLAUDE_MODEL = "claude-opus-5-5";

const WINDOW_LABELS: Record<string, string> = {
  five_hour: "5-hour",
  seven_day: "weekly",
  seven_day_opus: "weekly Opus",
  seven_day_sonnet: "weekly Sonnet",
};

export function botSkills(cwd: string): string[] {
  const dir = join(cwd, ".claude", "skills");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => existsSync(join(dir, name, "SKILL.md")))
    .sort();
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

class Inbox implements AsyncIterable<SDKUserMessage> {
  private queue: SDKUserMessage[] = [];
  private wake: (() => void) | null = null;
  private closed = false;
  steered = false;

  push(content: UserContent, priority?: "now") {
    if (this.closed) return false;
    if (priority) this.steered = true;
    this.queue.push({
      type: "user",
      message: { role: "user", content },
      parent_tool_use_id: null,
      ...(priority ? { priority } : {}),
    });
    this.wake?.();
    return true;
  }

  close() {
    this.closed = true;
    this.wake?.();
  }

  async *[Symbol.asyncIterator]() {
    while (true) {
      const next = this.queue.shift();
      if (next) {
        yield next;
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
  private readonly profiles: ClaudeProfile[];
  private inboxes = new Map<string, Inbox>();
  private contextWindow: number | null = null;

  constructor(
    private readonly log: (line: string) => void = () => {},
    private readonly cuaRepl: Record<string, unknown> | null = null,
    directories: readonly string[] = [],
  ) {
    this.profiles = directories.length ? directories.map((dir) => new ClaudeProfile(dir)) : [new ClaudeProfile()];
  }

  get computerUse() {
    return !!this.cuaRepl && !!computerServer(this.cuaRepl);
  }

  async run(
    request: TurnRequest & { profileHandoff?: () => string },
    emit: (event: HarnessEvent) => void,
  ): Promise<TurnResult> {
    const session = request.session;
    const owner = session && this.profiles.find((profile) => profile.owns(session));
    const profiles = owner ? [owner, ...this.profiles.filter((profile) => profile !== owner)] : this.profiles;
    for (const profile of profiles) {
      if (request.signal.aborted) return { session: session ?? "", status: "interrupted", error: null };
      if (limitEndsAt(profile.limits, Date.now()) !== null) continue;
      let attempt = request;
      if (session && profile !== owner) {
        if (!request.profileHandoff) continue;
        attempt = { ...request, session: null, instructions: request.instructions + request.profileHandoff() };
      }
      const result = await this.runProfile(profile, attempt, emit);
      if (!result.retry) return result.turn;
    }
    const limits = claudeLimits(this.profiles);
    if (limits?.blocked) {
      emit({ type: "limits", limits });
      return { session: "", status: "failed", error: "Claude usage limit" };
    }
    return {
      session: "",
      status: "failed",
      error: "No conversation found on the available Claude profile. Give a fresh brief without a worker name.",
    };
  }

  private async runProfile(profile: ClaudeProfile, request: TurnRequest, emit: (event: HarnessEvent) => void) {
    const inbox = new Inbox();
    const content = await userContent(answerInput(request), request.images);
    if (request.signal.aborted)
      return { turn: { session: request.session ?? "", status: "interrupted" as const, error: null } };
    inbox.push(content);
    if (request.session) this.inboxes.set(request.session, inbox);
    const abortController = new AbortController();
    const abort = () => abortController.abort();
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
    let rejected = false;
    let status: TurnResult["status"] = "failed";
    let error: string | null = null;
    const computer = request.computer && !request.projectOnly && this.cuaRepl ? computerServer(this.cuaRepl) : null;
    const pinned =
      request.browser && !request.projectOnly && this.cuaRepl
        ? browserServer(this.cuaRepl, request.browser.socket)
        : null;
    const browser = pinned
      ? { type: "stdio" as const, ...withScreenLease(pinned, request.tools, "browser", true) }
      : null;

    try {
      const run = query({
        prompt: inbox,
        options: {
          model: CLAUDE_MODEL,
          ...(request.projectOnly ? { tools: [] } : {}),
          effort: request.effort ?? CLAUDE_EFFORT,
          cwd: request.cwd,
          ...(request.session ? { resume: request.session.slice(profile.prefix.length) } : {}),
          abortController,
          includePartialMessages: true,
          permissionMode: "bypassPermissions",
          allowDangerouslySkipPermissions: true,
          settingSources: ["project"],
          settings: {
            claudeMdExcludes: [
              ...parentInstructionFiles(request.cwd),
              ...(profile.directory
                ? [join(profile.directory, "CLAUDE.md"), join(profile.directory, "rules", "**")]
                : []),
            ],
          },
          skills: botSkills(request.cwd),
          strictMcpConfig: true,
          systemPrompt: { type: "preset", preset: "claude_code", append: request.instructions },
          mcpServers: {
            [CHITTI_TOOL_SERVER]: {
              type: "http",
              url: request.tools.url,
              headers: { Authorization: `Bearer ${request.tools.token}` },
              timeout: 1_800_000,
            },
            ...(computer
              ? {
                  [COMPUTER_USE_SERVER]: {
                    type: "stdio" as const,
                    ...withScreenLease(computer, request.tools, "computer", true),
                  },
                }
              : {}),
            ...(browser ? { [BROWSER_TOOL_SERVER]: browser } : {}),
          },
          env: {
            ...profile.environment(),
            CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
            CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: "1",
            ENABLE_CLAUDEAI_MCP_SERVERS: "false",
            MCP_TIMEOUT: "120000",
          },
          stderr: (line: string) => this.log(line.trim()),
        },
      });

      for await (const message of run as AsyncIterable<SDKMessage>) {
        const m = message as Record<string, unknown> & SDKMessage;
        if (m.session_id && profile.prefix + m.session_id !== session) {
          session = profile.prefix + m.session_id;
          if (!request.session || session !== request.session) emit({ type: "session", session });
          if (!this.inboxes.has(session)) this.inboxes.set(session, inbox);
        }
        if (m.type === "assistant" && m.error === "rate_limit") rejected = true;
        if (m.type === "stream_event" || (m.type === "assistant" && !m.error) || m.type === "tool_progress")
          markStarted();
        if (m.type === "stream_event") this.onStream(m as never, blocks, usage, emit);
        else if (m.type === "assistant") this.onAssistant(m as never, emit, browsing);
        else if (m.type === "user" && Array.isArray(m.message.content)) {
          for (const block of m.message.content) {
            if (block.type === "tool_result") markStarted();
            if (block.type === "tool_result" && browsing.delete(block.tool_use_id) && !block.is_error)
              emit({ type: "browser.step.finished", itemId: block.tool_use_id });
          }
        } else if (m.type === "rate_limit_event") {
          const info = m.rate_limit_info;
          const blocked = info.status === "rejected";
          rejected ||= blocked;
          const resetsAt = info.resetsAt ? info.resetsAt * 1000 : null;
          const id = info.rateLimitType;
          profile.record(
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
          emit({ type: "limits", limits: claudeLimits(this.profiles)! });
        } else if (m.type === "system" && m.subtype === "compact_boundary") {
          const meta = (m as { compact_metadata?: { trigger?: string; pre_tokens?: number; post_tokens?: number } })
            .compact_metadata;
          this.log(
            `compacted ${session} (${meta?.trigger}): ${meta?.pre_tokens} -> ${meta?.post_tokens ?? "?"} tokens`,
          );
          emit({
            type: "step",
            itemId: `compact:${m.uuid}`,
            step: { kind: "think", title: "Tidied its notes to free up memory" },
          });
        } else if (m.type === "result") {
          const result = m as {
            subtype: string;
            is_error?: boolean;
            result?: string;
            errors?: string[];
            modelUsage?: Record<string, { contextWindow?: number }>;
          };
          if (
            m.total_cost_usd > 0 ||
            m.usage?.output_tokens > 0 ||
            m.usage?.input_tokens > 0 ||
            (m.usage?.cache_creation_input_tokens ?? 0) > 0 ||
            (m.usage?.cache_read_input_tokens ?? 0) > 0
          )
            markStarted();
          const models = result.modelUsage ?? {};
          this.contextWindow = (models[CLAUDE_MODEL] ?? Object.values(models)[0])?.contextWindow || this.contextWindow;
          if (usage.lastUsed) emit({ type: "context", usedTokens: usage.lastUsed, windowTokens: this.contextWindow });
          status = result.subtype === "success" && !result.is_error ? "completed" : "failed";
          if (status === "failed") error = result.errors?.join("; ") || result.result || result.subtype;
          inbox.close();
        }
      }
    } catch (caught) {
      if (abortController.signal.aborted) status = "interrupted";
      else error = caught instanceof Error ? caught.message : String(caught);
    } finally {
      inbox.close();
      this.inboxes.delete(session);
      if (request.session) this.inboxes.delete(request.session);
      request.signal.removeEventListener("abort", abort);
    }
    if (abortController.signal.aborted) status = "interrupted";
    else if (rejected && !started) status = "failed";
    const turn: TurnResult = { session, status, error: status === "failed" ? error : null };
    if (status !== "failed") return { turn };
    if ((started || inbox.steered) && !request.answerId) emit({ type: "accepted" });
    if (!rejected && !(error && LIMIT_ERROR.test(error))) return { turn };
    if (limitEndsAt(profile.limits, Date.now()) === null) {
      profile.record(true, null);
      emit({ type: "limits", limits: claudeLimits(this.profiles)! });
    }
    if (!claudeLimits(this.profiles)?.blocked) {
      if (!started && !inbox.steered) return { turn, retry: true };
      turn.error = "Claude stopped during this task. Check what already happened before continuing.";
    }
    return { turn };
  }

  async steer(session: string, text: string, images: string[]) {
    const inbox = this.inboxes.get(session);
    return inbox ? inbox.push(await userContent(text, images), "now") : false;
  }

  async limits(): Promise<Limits | null> {
    return claudeLimits(this.profiles);
  }

  async close() {}

  private onStream(
    m: {
      event: {
        type: string;
        index?: number;
        message?: { id: string; usage?: Record<string, number> };
        content_block?: { type: string };
        delta?: { type: string; text?: string };
      };
    },
    blocks: Map<string, string>,
    usage: { lastUsed: number },
    emit: (event: HarnessEvent) => void,
  ) {
    const e = m.event;
    if (e.type === "message_start" && e.message) {
      blocks.set("current", e.message.id);
      const u = e.message.usage ?? {};
      const used = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      if (used) usage.lastUsed = used;
      return;
    }
    const itemId = `${blocks.get("current")}:${e.index}`;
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

export async function askClaude(prompt: string, cwd: string): Promise<string> {
  let text = "";
  for await (const m of query({
    prompt,
    options: {
      model: CLAUDE_MODEL,
      cwd,
      tools: [],
      settingSources: [],
      strictMcpConfig: true,
      persistSession: false,
      env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", ENABLE_CLAUDEAI_MCP_SERVERS: "false" },
    },
  }) as AsyncIterable<SDKMessage>) {
    const r = m as { type: string; subtype?: string; result?: string };
    if (r.type === "result" && r.subtype === "success") text = r.result ?? "";
  }
  return text;
}
