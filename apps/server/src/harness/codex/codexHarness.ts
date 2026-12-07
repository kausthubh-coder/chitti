import type { CallSpeaker } from "@chitti/core/protocol";
import type { Voice, VoiceEvent, VoiceStart, VoiceThread } from "../../calls/voice.ts";
import { acceptsBrowserUse, browserServer, computerServer, withScreenLease } from "../browserUse.logic.ts";
import type { Harness, HarnessEvent, Limits, LimitWindow, TurnRequest, TurnResult } from "../harness.ts";
import { answerInput } from "../harness.ts";
import { BROWSER_TOOL_SERVER, CHITTI_TOOL_SERVER, codexItemStep } from "../steps.logic.ts";
import { COMPUTER_USE_SERVER } from "./codexHome.logic.ts";
import type { CodexHome } from "./codexHome.ts";
import { CodexRpc, type Notification, type ServerRequest } from "./codexRpc.ts";

export const CODEX_MODEL = "gpt-6.1-sol";
export const CODEX_EFFORT = "xhigh";

type RateWindow = { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null };
type RateSnapshot = { primary: RateWindow | null; secondary: RateWindow | null; rateLimitReachedType: string | null };

export type SkillsList = { data: { cwd: string; skills: { name: string; scope: string; enabled: boolean }[] }[] };

type ActiveTurn = {
  turnId: string | null;
  emit: (event: HarnessEvent) => void;
  texts: Map<string, string>;
  done: (status: TurnResult["status"], error: string | null) => void;
};

type CallListener = {
  on: (event: VoiceEvent) => void;
  answered: ((sdp: string) => void) | null;
  failed: ((message: string) => void) | null;
  turnId: string | null;
  final: string;
};

export const CALL_SETUP_MS = 30_000;

export const codexInput = (text: string, images: string[]) => [
  ...images.map((path) => ({ type: "localImage" as const, path })),
  { type: "text" as const, text },
];

const speaker = (role: unknown): CallSpeaker => (role === "user" ? "you" : "bot");

export function windowLabel(mins: number | null) {
  if (mins === 300) return "5-hour";
  if (mins === 10080) return "weekly";
  if (mins === null) return "window";
  return mins % 1440 === 0 ? `${mins / 1440}-day` : `${Math.round(mins / 60)}-hour`;
}

export function codexLimits(snapshot: RateSnapshot, at: number): Limits {
  const windows: LimitWindow[] = [];
  for (const [id, w] of [
    ["primary", snapshot.primary],
    ["secondary", snapshot.secondary],
  ] as const) {
    if (w)
      windows.push({
        id,
        label: windowLabel(w.windowDurationMins),
        usedPercent: w.usedPercent,
        resetsAt: w.resetsAt ? w.resetsAt * 1000 : null,
      });
  }
  return { harness: "codex", windows, blocked: Boolean(snapshot.rateLimitReachedType), at };
}

export class CodexHarness implements Harness {
  readonly name = "codex" as const;
  private rpc: CodexRpc;
  private loaded = new Set<string>();
  private active = new Map<string, ActiveTurn>();
  private calls = new Map<string, CallListener>();
  private lastLimits: Limits | null = null;
  private skillsTrimmed: Promise<void> | null = null;

  constructor(
    private readonly log: (line: string) => void = () => {},
    command = ["codex", "app-server"],
    private readonly home: CodexHome | null = null,
  ) {
    const env = home ? { ...process.env, CODEX_HOME: home.dir, HOME: home.home } : process.env;
    this.rpc = new CodexRpc(command, (request) => this.answer(request), log, env);
    this.rpc.onNotification((n) => this.onNotification(n));
  }

  skills(cwd: string) {
    return this.rpc.request<SkillsList>("skills/list", { cwds: [cwd], forceReload: true });
  }

  private trimBundledSkills() {
    this.skillsTrimmed ??= (async () => {
      if (!this.home) return;
      const listed = await this.skills(this.home.home);
      for (const skill of listed.data.flatMap((entry) => entry.skills))
        if (skill.scope === "system" && skill.enabled)
          await this.rpc.request("skills/config/write", { name: skill.name, enabled: false });
    })().catch((error) => {
      this.skillsTrimmed = null;
      this.log(`couldn't turn off Codex's bundled skills: ${error instanceof Error ? error.message : error}`);
    });
    return this.skillsTrimmed;
  }

  private async openThread(
    request: VoiceThread & { model?: string },
    started: (session: string) => void,
  ): Promise<string> {
    if (this.active.size === 0 && this.calls.size === 0 && (await this.rpc.restartIfUpgraded())) {
      this.loaded.clear();
      this.skillsTrimmed = null;
    }
    await this.trimBundledSkills();
    const cuaRepl = this.home?.cuaRepl;
    const pinned = request.browser && cuaRepl ? browserServer(cuaRepl, request.browser.socket) : null;
    const browser = pinned && { ...cuaRepl, ...withScreenLease(pinned, request.tools, "browser") };
    const computer = cuaRepl && computerServer(cuaRepl);
    const config = {
      "features.apps": false,
      model_reasoning_effort: CODEX_EFFORT,
      [`mcp_servers.${CHITTI_TOOL_SERVER}`]: {
        url: request.tools.url,
        http_headers: { Authorization: `Bearer ${request.tools.token}` },
        tool_timeout_sec: 1800,
      },
      ...(computer
        ? {
            [`mcp_servers.${COMPUTER_USE_SERVER}`]: {
              ...cuaRepl,
              ...withScreenLease(computer, request.tools, "computer"),
            },
          }
        : {}),
      ...(browser ? { [`mcp_servers.${BROWSER_TOOL_SERVER}`]: browser } : {}),
    };
    let threadId = request.session;
    if (threadId && !this.loaded.has(threadId)) {
      try {
        await this.rpc.request("thread/resume", {
          threadId,
          excludeTurns: true,
          cwd: request.cwd,
          model: request.model ?? CODEX_MODEL,
          developerInstructions: request.instructions,
          config,
        });
        this.loaded.add(threadId);
      } catch {
        threadId = null;
      }
    }
    if (!threadId) {
      const opened = await this.rpc.request<{ thread: { id: string } }>("thread/start", {
        model: request.model ?? CODEX_MODEL,
        cwd: request.cwd,
        approvalPolicy: "never",
        sandbox: "danger-full-access",
        developerInstructions: request.instructions,
        config,
      });
      threadId = opened.thread.id;
      this.loaded.add(threadId);
      started(threadId);
    }
    return threadId;
  }

  async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    const session = await this.openThread(request, (id) => emit({ type: "session", session: id }));
    if (request.signal.aborted) return { session, status: "interrupted", error: null };

    const finished = new Promise<TurnResult>((resolve) => {
      this.active.set(session, {
        turnId: null,
        emit,
        texts: new Map(),
        done: (status, error) => {
          this.active.delete(session);
          resolve({ session, status, error });
        },
      });
    });
    const abort = () => {
      const turn = this.active.get(session);
      if (turn?.turnId) this.rpc.request("turn/interrupt", { threadId: session, turnId: turn.turnId }).catch(() => {});
    };
    request.signal.addEventListener("abort", abort, { once: true });
    const call = this.calls.get(session);
    if (call?.turnId) {
      const turnId = call.turnId;
      call.turnId = null;
      const turn = this.active.get(session);
      if (turn) turn.turnId = turnId;
      const steered = await this.rpc
        .request("turn/steer", {
          threadId: session,
          expectedTurnId: turnId,
          input: codexInput(answerInput(request), request.images),
        })
        .then(
          () => true,
          () => false,
        );
      if (!steered && turn) turn.turnId = null;
      if (steered) {
        if (request.answerId) emit({ type: "accepted" });
        const result = await finished;
        request.signal.removeEventListener("abort", abort);
        return result;
      }
    }
    try {
      const started = await this.rpc.request<{ turn: { id: string } }>("turn/start", {
        threadId: session,
        input: codexInput(answerInput(request), request.images),
      });
      if (request.answerId) emit({ type: "accepted" });
      const turn = this.active.get(session);
      if (turn) turn.turnId ??= started.turn.id;
      if (request.signal.aborted) abort();
    } catch (error) {
      this.active.get(session)?.done("failed", error instanceof Error ? error.message : String(error));
    }
    const result = await finished;
    request.signal.removeEventListener("abort", abort);
    return result;
  }

  async steer(session: string, text: string, images: string[]) {
    const turn = this.active.get(session);
    if (!turn?.turnId) return false;
    try {
      await this.rpc.request("turn/steer", {
        threadId: session,
        expectedTurnId: turn.turnId,
        input: codexInput(text, images),
      });
      return true;
    } catch {
      return false;
    }
  }

  voice(): Voice {
    return {
      start: (start, on) => this.startCall(start, on),
      appendAudio: (session, data, samplesPerChannel) =>
        this.rpc
          .request("thread/realtime/appendAudio", {
            threadId: session,
            audio: { data, sampleRate: 24_000, numChannels: 1, samplesPerChannel },
          })
          .then(() => {}),
      speak: (session, text) =>
        this.rpc.request("thread/realtime/appendSpeech", { threadId: session, text }).then(() => {}),
      note: (session, text) =>
        this.rpc.request("thread/realtime/appendText", { threadId: session, text, role: "developer" }).then(() => {}),
      stop: (session) => this.rpc.request("thread/realtime/stop", { threadId: session }).then(() => {}),
    };
  }

  private async startCall(start: VoiceStart, on: (event: VoiceEvent) => void) {
    const session = await this.openThread(start.thread, (id) => on({ type: "session", session: id }));
    const previous = this.calls.get(session);
    if (previous) {
      this.calls.delete(session);
      previous.on({ type: "closed", error: "replaced by a new call" });
      await this.rpc.request("thread/realtime/stop", { threadId: session }).catch(() => {});
    }
    const call: CallListener = { on, answered: null, failed: null, turnId: null, final: "" };
    this.calls.set(session, call);
    const answer = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Codex didn't answer the call in time")), CALL_SETUP_MS);
      call.answered = (sdp) => {
        clearTimeout(timer);
        resolve(sdp);
      };
      call.failed = (message) => {
        clearTimeout(timer);
        reject(new Error(message));
      };
    });
    try {
      await this.rpc.request("thread/realtime/start", {
        threadId: session,
        outputModality: "audio",
        version: "v3",
        includeStartupContext: false,
        transport: { type: "webrtc", sdp: start.sdp },
        prompt: start.prompt,
        initialItems: start.context,
        voice: start.voice,
        voiceSessionId: start.callId,
        realtimeStartInstructions: start.workerNote,
      });
      const sdp = await answer;
      call.answered = null;
      call.failed = null;
      return { sdp, session };
    } catch (error) {
      this.calls.delete(session);
      throw error;
    }
  }

  private onRealtime(threadId: string, call: CallListener, method: string, params: Record<string, unknown>) {
    switch (method) {
      case "thread/realtime/sdp":
        call.answered?.(String(params.sdp ?? ""));
        return;
      case "thread/realtime/error": {
        const message = String(params.message ?? "call failed");
        if (call.failed) {
          call.failed(message);
          return;
        }
        this.calls.delete(threadId);
        call.on({ type: "closed", error: message });
        return;
      }
      case "thread/realtime/closed":
        if (this.calls.get(threadId) === call) this.calls.delete(threadId);
        call.on({ type: "closed", error: null });
        return;
      case "thread/realtime/transcript/delta":
        call.on({ type: "caption", role: speaker(params.role), text: String(params.delta ?? "") });
        return;
      case "thread/realtime/transcript/done":
        call.on({ type: "said", role: speaker(params.role), text: String(params.text ?? "") });
        return;
    }
  }

  private onCallTurn(call: CallListener, method: string, params: Record<string, unknown>) {
    const item = params.item as Record<string, unknown> | undefined;
    switch (method) {
      case "turn/started":
        call.turnId = (params.turn as { id: string }).id;
        call.final = "";
        return;
      case "item/completed": {
        if (!item) return;
        if (item.type === "agentMessage") {
          const text = String(item.text ?? "").trim();
          if (text) call.final = text;
          return;
        }
        const step = codexItemStep(item);
        if (step) call.on({ type: "step", step });
        return;
      }
      case "turn/completed":
        call.turnId = null;
        call.on({ type: "worked", text: call.final });
        call.final = "";
        return;
    }
  }

  async limits() {
    try {
      const read = await this.rpc.request<{ rateLimits: RateSnapshot }>("account/rateLimits/read", null);
      this.lastLimits = codexLimits(read.rateLimits, Date.now());
    } catch {}
    return this.lastLimits;
  }

  async close() {
    await this.rpc.close();
  }

  private async answer(request: ServerRequest): Promise<unknown> {
    if (request.method.endsWith("/requestApproval")) {
      if (request.method === "item/permissions/requestApproval")
        return { permissions: request.params.permissions ?? {}, scope: "turn" };
      return { decision: "accept" };
    }
    if (request.method === "mcpServer/elicitation/request")
      return acceptsBrowserUse(request.params._meta)
        ? { action: "accept", content: {}, _meta: null }
        : { action: "decline", content: null, _meta: null };
    if (request.method === "item/tool/requestUserInput") return { answers: {} };
    throw new Error(`Chitti doesn't handle ${request.method}`);
  }

  private onNotification({ method, params }: Notification) {
    if (method === "chitti/exited") {
      this.loaded.clear();
      this.skillsTrimmed = null;
      for (const turn of this.active.values()) turn.done("failed", "Codex stopped unexpectedly");
      for (const call of this.calls.values()) call.on({ type: "closed", error: "Codex stopped unexpectedly" });
      this.calls.clear();
      return;
    }
    if (method === "account/rateLimits/updated") {
      const snapshot = params.rateLimits as RateSnapshot;
      const fresh = codexLimits(snapshot, Date.now());
      this.lastLimits = fresh.windows.length
        ? fresh
        : this.lastLimits && { ...this.lastLimits, blocked: fresh.blocked, at: fresh.at };
      for (const turn of this.active.values())
        if (this.lastLimits) turn.emit({ type: "limits", limits: this.lastLimits });
      return;
    }
    const threadId = params.threadId as string | undefined;
    const turn = threadId ? this.active.get(threadId) : undefined;
    const call = threadId ? this.calls.get(threadId) : undefined;
    if (threadId && call && method.startsWith("thread/realtime/")) {
      this.onRealtime(threadId, call, method, params);
      return;
    }
    if (call && !turn) {
      this.onCallTurn(call, method, params);
      return;
    }
    if (!turn) return;
    const item = params.item as Record<string, unknown> | undefined;
    switch (method) {
      case "turn/started":
        turn.turnId ??= (params.turn as { id: string }).id;
        return;
      case "item/agentMessage/delta": {
        const itemId = params.itemId as string;
        const text = (turn.texts.get(itemId) ?? "") + String(params.delta ?? "");
        turn.texts.set(itemId, text);
        turn.emit({ type: "text", itemId, text, done: false });
        return;
      }
      case "item/completed": {
        if (!item) return;
        if (item.type === "agentMessage") {
          const text = String(item.text ?? "");
          if (text.trim()) turn.emit({ type: "text", itemId: String(item.id), text, done: true });
          return;
        }
        const step = codexItemStep(item);
        if (step) turn.emit({ type: "step", itemId: String(item.id), step });
        return;
      }
      case "thread/tokenUsage/updated": {
        const usage = params.tokenUsage as {
          last: { inputTokens: number; outputTokens: number };
          modelContextWindow: number | null;
        };
        turn.emit({
          type: "context",
          usedTokens: usage.last.inputTokens + usage.last.outputTokens,
          windowTokens: usage.modelContextWindow,
        });
        return;
      }
      case "turn/completed": {
        const done = params.turn as { status: string; error?: { message?: string } | null };
        const status =
          done.status === "completed" ? "completed" : done.status === "interrupted" ? "interrupted" : "failed";
        turn.done(status, done.error?.message ?? null);
        return;
      }
      case "error": {
        if (params.willRetry) return;
        const error = params.error as { message?: string } | undefined;
        if (error?.message) turn.done("failed", error.message);
        return;
      }
    }
  }
}
