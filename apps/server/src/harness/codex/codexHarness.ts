import { tmpdir } from "node:os";
import { SUMMARY_RULES } from "../../bots/record.logic.ts";
import { FULL_SHARE, WORKING_WINDOW_TOKENS } from "../../bots/session.logic.ts";
import { browserServer, computerServer, withScreenLease } from "../browserUse.logic.ts";
import {
  type Account,
  answerInput,
  type Harness,
  type HarnessEvent,
  type Limits,
  type LimitWindow,
  type SignIn,
  TOOL_WAIT_MS,
  type TurnRequest,
  type TurnResult,
} from "../harness.ts";
import { BROWSER_TOOL_SERVER, CHITTI_TOOL_SERVER, codexItemStep } from "../steps.logic.ts";
import { CodexRejection, codexTurnFailure } from "./codexFailure.logic.ts";
import { COMPUTER_USE_SERVER } from "./codexHome.logic.ts";
import type { CodexHome } from "./codexHome.ts";
import { newestModel } from "./codexModels.logic.ts";
import { CodexRpc, type Notification, type ServerRequest } from "./codexRpc.ts";

export const CODEX_EFFORT = "xhigh";

type RateWindow = { usedPercent: number; windowDurationMins: number | null; resetsAt: number | null };
type RateSnapshot = { primary: RateWindow | null; secondary: RateWindow | null; rateLimitReachedType: string | null };

export type SkillsList = { data: { cwd: string; skills: { name: string; scope: string; enabled: boolean }[] }[] };

type ActiveTurn = {
  turnId: string | null;
  calls: TurnRequest["calls"];
  heard: TurnRequest["heard"];
  quietItem: string | null;
  worked: boolean;
  acknowledge: () => void;
  emit: (event: HarnessEvent) => void;
  texts: Map<string, string>;
  done: (status: TurnResult["status"], rejection?: CodexRejection) => void;
};

type CodexTurn = {
  id: string;
  status: string;
  error?: Parameters<typeof codexTurnFailure>[0];
  items?: { type: string }[];
};

function finishTurn(turn: ActiveTurn, result: CodexTurn) {
  if (result.items?.some((item) => item.type !== "userMessage")) turn.worked = true;
  if (result.status === "completed" || result.status === "interrupted") turn.done(result.status);
  else turn.done("failed", codexTurnFailure(result.error));
}

export type CodexLiveEvent =
  | { type: "caption" | "said"; role: "you" | "bot"; text: string }
  | { type: "handoff"; request: string }
  | { type: "closed"; message: string };

export type CodexLive = {
  sdp: string;
  say(text: string): void;
  note(text: string): void;
  close(): void;
};

type TurnInput = Pick<TurnRequest, "answerId" | "signal" | "text" | "images" | "model" | "effort" | "calls" | "heard">;

const NOT_CALLS = ["userMessage", "agentMessage", "reasoning", "plan", "contextCompaction"];
const QUIET_ITEMS = ["reasoning", "contextCompaction"];

const _readOnly = { type: "readOnly" as const, networkAccess: false };

export const codexInput = (text: string, images: string[]) => [
  ...images.map((path) => ({ type: "localImage" as const, path })),
  { type: "text" as const, text },
];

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
  private catalog: Promise<string[]> | null = null;
  private catalogExpires = 0;
  private loaded = new Map<string, string>();
  private active = new Map<string, ActiveTurn>();
  private lastLimits: Limits | null = null;
  private skillsTrimmed: Promise<void> | null = null;
  private lives = new Map<string, (method: string, params: Record<string, unknown>) => void>();
  private signIns = new Map<string, (success: boolean) => void>();

  constructor(
    private readonly log: (line: string) => void = () => {},
    command = ["codex", "app-server"],
    private readonly home: CodexHome | null = null,
    answerMs?: number,
  ) {
    const { PATH, USER, LOGNAME, SHELL, LANG, TMPDIR, LC_ALL, TERM } = process.env;
    const env = { PATH, USER, LOGNAME, SHELL, LANG, TMPDIR, LC_ALL, TERM, CODEX_HOME: home?.dir, HOME: home?.home };
    this.rpc = new CodexRpc(command, (request) => this.answer(request), log, env, undefined, answerMs);
    this.rpc.onNotification((n) => this.onNotification(n));
  }

  get computerUse() {
    return !!this.home?.cuaRepl && !!computerServer(this.home.cuaRepl);
  }

  skills(cwd: string) {
    return this.rpc.request<SkillsList>("skills/list", { cwds: [cwd], forceReload: true });
  }

  private trimBundledSkills() {
    this.skillsTrimmed ??= (async () => {
      if (!this.home) return;
      const listed = await this.skills(this.home.home);
      for (const skill of (listed.data ?? []).flatMap((entry) => entry.skills))
        if (skill.scope === "system" && skill.enabled)
          await this.rpc.request("skills/config/write", { name: skill.name, enabled: false });
    })().catch((error) => {
      this.skillsTrimmed = null;
      if (!(error instanceof CodexRejection) || error.reason !== "rejected") throw error;
      this.log("Codex could not disable bundled skills.");
    });
    return this.skillsTrimmed;
  }

  private async listModels() {
    const models: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const response: { data?: { model: string; hidden?: boolean }[]; nextCursor?: string } = await this.rpc.request(
        "model/list",
        { cursor },
      );
      for (const entry of response.data ?? []) if (!entry.hidden && entry.model) models.push(entry.model);
      if (!response.nextCursor) return models;
      cursor = response.nextCursor;
    }
    throw new CodexRejection("outage");
  }

  private async model(family: "sol" | "astra") {
    if (!this.catalog || Date.now() >= this.catalogExpires) {
      const catalog = this.listModels();
      this.catalog = catalog;
      this.catalogExpires = Date.now() + 5 * 60_000;
      catalog.catch(() => {
        if (this.catalog === catalog) this.catalog = null;
      });
    }
    const model = newestModel(await this.catalog, family);
    if (model) return model;
    this.catalog = null;
    throw new CodexRejection("model");
  }

  private async openThread(request: TurnRequest, started: (session: string) => void): Promise<string> {
    if (this.active.size === 0 && this.lives.size === 0 && (await this.rpc.restartIfUpgraded())) {
      this.catalog = null;
      this.loaded.clear();
      this.skillsTrimmed = null;
    }
    await this.trimBundledSkills();
    const family = request.model === "astra" ? "astra" : "sol";
    const model = await this.model(family);
    const cuaRepl = this.home?.cuaRepl;
    const pinned = request.browser && cuaRepl ? browserServer(cuaRepl, request.browser.socket) : null;
    const runtime = { ...cuaRepl, tool_timeout_sec: TOOL_WAIT_MS / 1000 };
    const browser = pinned && { ...runtime, ...withScreenLease(pinned, request.tools, "browser") };
    const computer = request.computer && cuaRepl ? computerServer(cuaRepl) : null;
    const sandbox = "workspace-write";
    const config = {
      "features.apps": false,
      "features.shell_tool": true,
      "features.multi_agent": false,
      model_auto_compact_token_limit: Math.round(WORKING_WINDOW_TOKENS * FULL_SHARE),
      compact_prompt: `Summarize this conversation so you can carry on from the summary alone. ${SUMMARY_RULES}`,
      model_reasoning_effort: request.effort ?? (family === "astra" ? "high" : CODEX_EFFORT),
      [`mcp_servers.${CHITTI_TOOL_SERVER}`]: {
        url: request.tools.url,
        http_headers: { Authorization: `Bearer ${request.tools.token}` },
        default_tools_approval_mode: "approve",
        tool_timeout_sec: TOOL_WAIT_MS / 1000,
      },
      ...(computer
        ? {
            [`mcp_servers.${COMPUTER_USE_SERVER}`]: {
              ...runtime,
              ...withScreenLease(computer, request.tools, "computer"),
            },
          }
        : {}),
      ...(browser ? { [`mcp_servers.${BROWSER_TOOL_SERVER}`]: browser } : {}),
    };
    let threadId = request.session;
    const binding = JSON.stringify([
      request.cwd,
      model,
      config.model_reasoning_effort,
      sandbox,
      !!computer,
      pinned ? request.browser!.socket : null,
      request.tools.url,
      Bun.hash(request.tools.token).toString(),
      request.scripts?.folders ?? [],
    ]);
    const refreshing = threadId && this.loaded.has(threadId) && this.loaded.get(threadId) !== binding;
    if (threadId && refreshing) {
      if (this.active.has(threadId)) throw new Error("The worker is still busy.");
      await this.rpc.request("thread/unsubscribe", { threadId });
    }
    if (threadId && (refreshing || !this.loaded.has(threadId))) {
      try {
        await this.rpc.request("thread/resume", {
          threadId,
          excludeTurns: true,
          cwd: request.cwd,
          sandbox,
          approvalPolicy: "never",
          model,
          developerInstructions: request.instructions,
          config,
        });
        this.loaded.set(threadId, binding);
      } catch (error) {
        if (refreshing || !(error instanceof CodexRejection) || error.reason !== "session" || family === "astra")
          throw error;
        threadId = null;
      }
    }
    if (!threadId) {
      const opened = await this.rpc.request<{ thread: { id: string } }>("thread/start", {
        model,
        cwd: request.cwd,
        approvalPolicy: "never",
        sandbox,
        developerInstructions: request.instructions,
        config,
      });
      threadId = opened.thread.id;
      this.loaded.set(threadId, binding);
      started(threadId);
    }
    return threadId;
  }

  async run(request: TurnRequest, emit: (event: HarnessEvent) => void): Promise<TurnResult> {
    let session = request.session ?? "";
    if (request.signal.aborted) return { session, status: "interrupted", error: null };
    try {
      session = await this.openThread(request, (id) => emit({ type: "session", session: id }));
    } catch (error) {
      this.catalog = null;
      if (request.signal.aborted) return { session, status: "interrupted", error: null };
      const { message, failure } = error instanceof CodexRejection ? error : new CodexRejection("outage");
      return { session, status: "failed", error: message, failure };
    }
    if (request.signal.aborted) return { session, status: "interrupted", error: null };
    return this.takeTurn(session, request, emit, {
      type: "workspaceWrite",
      writableRoots: [request.cwd, ...(request.scripts?.folders ?? [])],
      networkAccess: false,
      excludeSlashTmp: true,
      excludeTmpdirEnvVar: true,
    });
  }

  private async takeTurn(
    session: string,
    request: TurnInput,
    emit: (event: HarnessEvent) => void,
    sandboxPolicy: Record<string, unknown>,
  ): Promise<TurnResult> {
    if (this.active.has(session))
      return { session, status: "failed", error: "The worker is still busy.", failure: "failed" };
    let accepted = false;
    const accept = () => {
      if (accepted) return;
      accepted = true;
      emit({ type: "accepted" });
    };
    const finished = new Promise<TurnResult>((resolve) => {
      const turn: ActiveTurn = {
        turnId: null,
        calls: request.calls,
        heard: request.heard,
        quietItem: null,
        worked: false,
        acknowledge: () => {
          if (request.answerId) accept();
        },
        emit,
        texts: new Map(),
        done: (status, rejection) => {
          if (this.active.get(session) !== turn) return;
          this.active.delete(session);
          if (!rejection) {
            resolve({ session, status, error: null });
            return;
          }
          const { reason, message, failure } = rejection;
          if (reason === "model" || reason === "login") this.catalog = null;
          if (turn.worked || (reason === "uncertain" && !request.answerId)) accept();
          resolve({ session, status, error: message, failure });
        },
      };
      this.active.set(session, turn);
    });
    const abort = () => {
      const turn = this.active.get(session);
      if (!turn?.turnId) return;
      this.rpc.request("turn/interrupt", { threadId: session, turnId: turn.turnId }).catch((error: unknown) => {
        if (this.active.get(session) !== turn) return;
        if (error instanceof CodexRejection) return turn.done("interrupted");
        this.log("Codex didn't answer an interrupt. Restarting its app-server.");
        return this.rpc.close();
      });
    };
    request.signal.addEventListener("abort", abort, { once: true });
    try {
      const started = await this.rpc.request<{ turn: CodexTurn }>("turn/start", {
        threadId: session,
        sandboxPolicy,
        input: codexInput(answerInput(request), request.images),
        ...(request.model === "astra" ? { effort: request.effort ?? "high" } : {}),
      });
      const turn = this.active.get(session);
      if (!started?.turn?.id) throw new CodexRejection("uncertain");
      if (turn) turn.turnId ??= started.turn.id;
      if (["failed", "completed", "interrupted"].includes(started.turn.status)) {
        if (turn) finishTurn(turn, started.turn);
      } else {
        if (request.answerId) accept();
        if (request.signal.aborted) abort();
      }
    } catch (error) {
      const rejected = error instanceof CodexRejection && error.reason !== "rejected";
      this.active.get(session)?.done("failed", rejected ? error : new CodexRejection("uncertain"));
    }
    const result = await finished;
    request.signal.removeEventListener("abort", abort);
    return result;
  }

  async live(
    call: { id: string; sdp: string; prompt: string },
    on: (event: CodexLiveEvent) => void,
  ): Promise<CodexLive> {
    await this.trimBundledSkills();
    const opened = await this.rpc.request<{ thread: { id: string } }>("thread/start", {
      cwd: this.home?.home ?? tmpdir(),
      model: await this.model("sol"),
      ephemeral: true,
      sandbox: "read-only",
      environments: [],
      approvalPolicy: "never",
      config: { "features.apps": false, "features.shell_tool": false, "features.multi_agent": false },
    });
    const threadId = opened.thread.id;
    const send = (method: string, params: Record<string, unknown>) =>
      this.rpc.request(method, { threadId, ...params }).catch((error: unknown) => {
        this.log(`Codex live voice: ${method} failed: ${error instanceof Error ? error.message : error}`);
      });
    const close = () => {
      if (!this.lives.delete(threadId)) return;
      void send("thread/realtime/stop", {}).then(() => send("thread/unsubscribe", {}));
    };
    const answer = Promise.withResolvers<string>();
    this.lives.set(threadId, (method, params) => {
      const role = params.role === "user" ? "you" : "bot";
      switch (method) {
        case "thread/realtime/sdp":
          return answer.resolve(String(params.sdp ?? ""));
        case "thread/realtime/transcript/delta":
          return on({ type: "caption", role, text: String(params.delta ?? "") });
        case "thread/realtime/transcript/done":
          return on({ type: "said", role, text: String(params.text ?? "") });
        case "thread/realtime/itemAdded": {
          const item = params.item as { type?: string; input_transcript?: string } | null;
          if (item?.type === "handoff_request") on({ type: "handoff", request: item.input_transcript ?? "" });
          return;
        }
        case "turn/started":
          void send("turn/interrupt", { turnId: (params.turn as { id: string }).id });
          return;
        case "chitti/exited":
        case "thread/realtime/closed":
        case "thread/realtime/error": {
          const message = String(params.message ?? "Codex closed the call");
          this.lives.delete(threadId);
          answer.reject(new Error(message));
          on({ type: "closed", message });
          if (method === "thread/realtime/error") void send("thread/unsubscribe", {});
        }
      }
    });
    try {
      const [sdp] = await Promise.all([
        answer.promise,
        this.rpc.request("thread/realtime/start", {
          threadId,
          outputModality: "audio",
          version: "v3",
          clientManagedHandoffs: true,
          includeStartupContext: false,
          transport: { type: "webrtc", sdp: call.sdp },
          prompt: call.prompt,
          initialItems: [],
          voiceSessionId: call.id,
        }),
      ]);
      return {
        sdp,
        say: (text) => void send("thread/realtime/appendSpeech", { text }),
        note: (text) => void send("thread/realtime/appendText", { text, role: "developer" }),
        close,
      };
    } catch (error) {
      close();
      throw error;
    }
  }

  async steer(session: string, text: string, images: string[], id?: string) {
    const turn = this.active.get(session);
    if (!turn?.turnId) return false;
    try {
      turn.worked = true;
      await this.rpc.request("turn/steer", {
        threadId: session,
        expectedTurnId: turn.turnId,
        input: codexInput(text, images),
        ...(id ? { clientUserMessageId: id } : {}),
      });
      return true;
    } catch {
      return false;
    }
  }

  async limits() {
    try {
      const read = await this.rpc.request<{ rateLimits: RateSnapshot }>("account/rateLimits/read", null);
      this.lastLimits = codexLimits(read.rateLimits, Date.now());
    } catch {}
    return this.lastLimits;
  }

  async account(): Promise<Account | null> {
    const read = await this.rpc
      .request<{ account?: { email?: string | null; planType?: string } | null }>("account/read", {})
      .catch((error: unknown) => {
        this.log(`Couldn't read the Codex login: ${error instanceof Error ? error.message : error}`);
        return {} as { account?: undefined };
      });
    if (read.account === undefined) return null;
    return { signedIn: !!read.account, name: read.account?.email ?? null, plan: read.account?.planType ?? null };
  }

  async signIn(): Promise<SignIn> {
    const login = await this.rpc.request<{ loginId: string; verificationUrl: string; userCode: string }>(
      "account/login/start",
      { type: "chatgptDeviceCode" },
    );
    const done = new Promise<void>((resolve, reject) => {
      this.signIns.set(login.loginId, (success) =>
        success ? resolve() : reject(new Error("Codex did not finish the sign-in. Start it again.")),
      );
    });
    done.catch(() => {});
    return { url: login.verificationUrl, code: login.userCode, done, finish: () => done };
  }

  async close() {
    await this.rpc.close();
  }

  private async answer(request: ServerRequest): Promise<unknown> {
    if (request.method.endsWith("/requestApproval")) {
      if (request.method === "item/permissions/requestApproval") return { permissions: {}, scope: "turn" };
      return { decision: "decline" };
    }
    if (request.method === "mcpServer/elicitation/request") return { action: "decline", content: null, _meta: null };
    if (request.method === "item/tool/requestUserInput") return { answers: {} };
    throw new Error(`Chitti doesn't handle ${request.method}`);
  }

  private onNotification({ method, params }: Notification) {
    if (method === "chitti/exited") {
      this.catalog = null;
      this.loaded.clear();
      this.skillsTrimmed = null;
      for (const turn of this.active.values()) turn.done("failed", new CodexRejection("uncertain"));
      for (const finish of this.signIns.values()) finish(false);
      this.signIns.clear();
      for (const live of [...this.lives.values()]) live(method, params);
      return;
    }
    if (method === "account/updated") {
      this.catalog = null;
      this.lastLimits = null;
      return;
    }
    if (method === "account/login/completed") {
      const loginId = String(params.loginId);
      this.signIns.get(loginId)?.(params.success === true);
      this.signIns.delete(loginId);
      return;
    }
    if (method === "account/rateLimits/updated") {
      const snapshot = params.rateLimits as RateSnapshot;
      const fresh = codexLimits(snapshot, Date.now());
      this.lastLimits = fresh.windows.length ? fresh : { ...fresh, windows: this.lastLimits?.windows ?? [] };
      for (const turn of this.active.values())
        if (this.lastLimits) turn.emit({ type: "limits", limits: this.lastLimits });
      return;
    }
    const threadId = params.threadId as string | undefined;
    if (threadId && method === "thread/closed") this.loaded.delete(threadId);
    const live = threadId ? this.lives.get(threadId) : undefined;
    if (live) return live(method, params);
    const turn = threadId ? this.active.get(threadId) : undefined;
    if (!turn) return;
    const turnId = params.turnId ?? (params.turn as { id?: string } | undefined)?.id;
    if (turn.turnId && turnId && turn.turnId !== turnId) return;
    const item = params.item as Record<string, unknown> | undefined;
    if (
      ((method === "item/started" || method === "item/completed") && item && item.type !== "userMessage") ||
      method === "item/agentMessage/delta" ||
      method === "thread/tokenUsage/updated"
    )
      turn.worked = true;
    if (method === "item/completed" && item?.type === "userMessage" && item.clientId)
      turn.emit({ type: "read", id: String(item.clientId) });
    if (item && !NOT_CALLS.includes(String(item.type))) {
      if (method === "item/started") turn.calls?.started(String(item.id), String(item.tool ?? item.type));
      if (method === "item/completed") turn.calls?.ended(String(item.id));
    }
    if (method === "item/started" && QUIET_ITEMS.includes(String(item?.type))) turn.quietItem = String(item?.id);
    if (method === "error" || (method === "item/completed" && String(item?.id) === turn.quietItem))
      turn.quietItem = null;
    turn.heard?.(turn.quietItem !== null);
    switch (method) {
      case "turn/started":
        turn.turnId ??= (params.turn as { id: string }).id;
        turn.acknowledge();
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
        finishTurn(turn, params.turn as CodexTurn);
        return;
      }
      case "error": {
        if (params.willRetry) return;
        const error = params.error as { message?: string } | undefined;
        turn.done("failed", codexTurnFailure(error));
        return;
      }
    }
  }
}
