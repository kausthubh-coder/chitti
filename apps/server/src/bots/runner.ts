import {
  APPS,
  DESKTOP,
  type HarnessName,
  type Live,
  type QueuedMessage,
  type ReplyTiming,
  type Step,
  type WorkerReport,
} from "@chitti/core/protocol";
import { isQuiet, mayBecomeQuiet } from "@chitti/core/signals.logic";
import type { VoiceThread } from "../calls/voice.ts";
import { liveWithoutTags, withoutTags } from "../chat/chat.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { Harness, Limits, ToolServer, TurnResult } from "../harness/harness.ts";
import type { Leases } from "../leases/leases.ts";
import { memoryBlock } from "../memory/memory.logic.ts";
import { type RunOutcome, type RunRequest, routineRunSummary } from "../routines/history.ts";
import type { ToolRole } from "../tools/gateway.ts";
import { startReply } from "../usage/timings.logic.ts";
import { ensureBotFolder } from "./folders.ts";
import { handoff, managerInstructions, workerInstructions } from "./instructions.logic.ts";
import {
  atLimit,
  BLOCKED_RETRY_MS,
  catchUp,
  IDLE_COMPACT_MIN_TOKENS,
  IDLE_COMPACT_MS,
  LIMIT_ERROR,
  type LimitsByHarness,
  limitEndsAt,
  lostSession,
  pickManager,
  type Seen,
  seenNow,
  sessionReason,
  workerReady,
} from "./session.logic.ts";
import {
  freeWorker,
  MAIN_WORKER,
  MAX_WORKERS,
  WORKER_HARNESS,
  type WorkerKind,
  workerKind,
  workerLabel,
  workerTag,
} from "./workers.logic.ts";

export type RunnerDeps = {
  log: EventLog;
  leases: Leases;
  harnesses: Partial<Record<HarnessName, Harness>>;
  tools: (botId: string, role: ToolRole) => ToolServer;
  browser?: (botId: string) => Promise<{ socket: string } | null>;
  home: string;
  sharedSkills: string | null;
  newId: () => string;
  live: (live: Live | { botId: string; itemId: string; text: null }) => void;
  report?: (line: string) => void;
  onLimits?: (limits: Limits) => void;
  compactAfterMs?: number;
  holdReportsMs?: number;
  answerRetryMs?: number;
  deliverOnCall?: (botId: string, call: NonNullable<QueuedMessage["call"]>, text: string) => Promise<boolean>;
};

export const HOLD_REPORTS_MS = 2 * 60_000;
const MAX_ANSWER_RETRIES = 2;

type Trail = { add: (step: Step) => void; split: () => void; close: () => void };

type Manager = {
  harness: HarnessName;
  session: string | null;
  controller: AbortController;
  heardHim?: true;
  routineRunIds?: readonly string[];
};

type Worker = {
  id: string;
  name: string;
  kind: WorkerKind;
  task: string;
  session: string | null;
  controller: AbortController;
  trail: Trail;
  quiet: boolean;
};

type Busy = {
  turnId: string;
  harness: HarnessName;
  status: TurnResult["status"];
  tokens: number;
  manager: Manager | null;
  workers: Map<string, Worker>;
  shown: boolean;
  routineRunIds: Set<string>;
  routineOutcome?: RunOutcome;
  signalTurn?: SignalTurn;
  stopped?: boolean;
};

export type SignalTurn = {
  text: (retrying: boolean) => string | null;
  label: () => { routine: string; routines?: string[] } | null;
  runIds: () => string[];
  putBack: (retrying: boolean, includeWebhooks: boolean) => void;
  stop: () => void;
  done: () => void;
};

export type Message = string | SignalTurn;

export type WorkRequest = { task: string; worker?: string; model?: WorkerKind };

type Context = { usedTokens: number; windowTokens: number | null };

type Pause = { waitingFor: Map<string, string>; human: "mac" | "browser" | null; wake: boolean };

type WorkerDone = { report: string; status: TurnResult["status"] };

const NAMES: Record<HarnessName, string> = { claude: "Opus", codex: "Sol" };

const clip = (text: string, max = 70) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export type Runner = ReturnType<typeof createRunner>;

export function createRunner(deps: RunnerDeps) {
  const { log, harnesses } = deps;
  const busy = new Map<string, Busy>();
  const limits: LimitsByHarness = {};
  const unavailableUntil: Partial<Record<HarnessName, number>> = {};
  const astraSessions = new Map<string, string>();
  const available = Object.keys(harnesses) as HarnessName[];
  const paused = new Map<string, Pause>();
  const sideThreads = new Map<string, Map<string, string>>();
  const holdTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const seen = new Map<string, Seen>();
  const idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const deliveringOnCall = new Set<string>();
  const answerRetries = new Map<string, ReturnType<typeof setTimeout>>();
  let closed = false;
  const compacting = new Map<string, { controller: AbortController; done: Promise<void> }>();

  const queued = (botId: string): QueuedMessage[] => log.state().bots[botId]?.queue ?? [];

  function setQueue(botId: string, queue: QueuedMessage[]) {
    if (!log.state().bots[botId] || (!queue.length && !queued(botId).length)) return;
    log.append({ type: "queue.changed", botId, queue });
  }

  function queue(
    botId: string,
    text: string,
    itemId: string | null,
    images: string[],
    routine?: RunRequest,
    routineRunIds?: string[],
  ) {
    setQueue(botId, [
      ...queued(botId),
      {
        text,
        itemId,
        images,
        ...(routine ? { routine } : {}),
        ...(routineRunIds?.length ? { routineRunIds } : {}),
      },
    ]);
  }

  const cutOff = (botId: string): string[] => log.state().bots[botId]?.cutOff ?? [];

  function setCutOff(botId: string, tasks: string[]) {
    if (!log.state().bots[botId] || (!tasks.length && !cutOff(botId).length)) return;
    log.append({ type: "cutoff.changed", botId, tasks });
  }

  const held = (botId: string): WorkerReport[] => log.state().bots[botId]?.reports ?? [];

  function setHeld(botId: string, reports: WorkerReport[]) {
    if (!log.state().bots[botId] || (!reports.length && !held(botId).length)) return;
    log.append({ type: "reports.changed", botId, reports });
  }

  function finishedAnyway(botId: string, task: string) {
    const tasks = cutOff(botId);
    const at = tasks.indexOf(task);
    if (at >= 0) setCutOff(botId, tasks.toSpliced(at, 1));
  }

  async function send(
    botId: string,
    message: Message,
    itemId: string | null = null,
    images: string[] = [],
    routine?: RunRequest,
  ) {
    const compaction = compacting.get(botId);
    if (compaction) {
      compaction.controller.abort();
      await compaction.done;
    }
    if (paused.has(botId) || (routine && busy.has(botId))) {
      if (typeof message === "string") queue(botId, message, itemId, images, routine);
      return;
    }
    if (typeof message !== "string" && busy.has(botId)) return;
    const manager = busy.get(botId)?.manager;
    if (manager) {
      if (typeof message !== "string") return;
      const text = message;
      const steered =
        !manager.controller.signal.aborted && manager.session
          ? await harnesses[manager.harness]!.steer(manager.session, text, images)
          : false;
      if (steered) manager.heardHim = true;
      if (!steered) {
        queue(botId, text, itemId, images);
        drain(botId);
      }
      return;
    }
    startManager(botId, message, itemId, images, undefined, routine);
  }

  function acknowledgeAnswer(botId: string, answerId: string, call?: QueuedMessage["call"]) {
    const waiting = queued(botId);
    if (!waiting.some((message) => message.answerId === answerId)) return;
    const queue = waiting.filter((message) => message.answerId !== answerId);
    if (call?.typed !== undefined) {
      log.append(
        { type: "call.said", botId, callId: call.id, role: "you", text: `(typed) ${call.typed}` },
        { type: "queue.changed", botId, queue },
      );
    } else setQueue(botId, queue);
  }

  function drain(botId: string) {
    if (closed || deliveringOnCall.has(botId)) return;
    clearTimeout(answerRetries.get(botId));
    answerRetries.delete(botId);
    const b = busy.get(botId);
    const pending = queued(botId);
    const waiting = pending.filter(
      (message) => !message.routineRunIds || message.routineRunIds.some((id) => b?.routineRunIds.has(id)),
    );
    if (waiting.length !== pending.length) setQueue(botId, waiting);
    const now = Date.now();
    const ready = waiting.findIndex((message) => (message.answerRetry?.at ?? 0) <= now);
    const next = paused.has(botId) || ready < 0 ? undefined : waiting[ready];
    const answerId = next?.answerId;
    if (answerId && next.call && deps.deliverOnCall) {
      const { call, text } = next;
      deliveringOnCall.add(botId);
      void deps
        .deliverOnCall(botId, call, text)
        .catch(() => false)
        .then((delivered) => {
          deliveringOnCall.delete(botId);
          if (closed) return;
          if (delivered) acknowledgeAnswer(botId, answerId, call);
          else {
            const queue = queued(botId);
            if (queue.some((message) => message.answerId === answerId))
              setQueue(
                botId,
                queue.map((message) => {
                  if (message.answerId !== answerId) return message;
                  const { call: _call, ...fallback } = message;
                  return fallback;
                }),
              );
          }
          drain(botId);
        });
      return;
    }
    if (b?.manager) return;
    if (!next) {
      settle(botId);
      if (!paused.has(botId)) {
        const retryAt = waiting.reduce(
          (earliest, message) => Math.min(earliest, message.answerRetry?.at ?? Infinity),
          Infinity,
        );
        if (retryAt < Infinity)
          answerRetries.set(
            botId,
            setTimeout(() => drain(botId), Math.max(0, retryAt - Date.now())),
          );
      }
      return;
    }
    const compaction = compacting.get(botId);
    if (compaction) {
      compaction.controller.abort();
      void compaction.done.then(() => drain(botId));
      return;
    }
    if (next.routine && b?.workers.size) return;
    if (b && !b.workers.size && !waiting.some((message) => message.routineRunIds)) endRoutineRuns(botId, b);
    if (!answerId) setQueue(botId, waiting.toSpliced(ready, 1));
    startManager(botId, next.text, next.itemId, next.images, answerId, next.routine, next.routineRunIds);
  }

  function unpause(botId: string) {
    if (!paused.delete(botId)) return false;
    log.append({ type: "bot.resumed", botId });
    return true;
  }

  function startManager(
    botId: string,
    message: Message,
    itemId: string | null,
    images: string[],
    answerId?: string,
    routine?: RunRequest,
    reportRunIds?: string[],
  ) {
    const crashed = (error: unknown) =>
      deps.report?.(`turn for ${botId} crashed: ${error instanceof Error ? error.stack : error}`);
    if (typeof message !== "string") {
      runManager(botId, message, null, [], null, false)
        .catch(crashed)
        .finally(() => drain(botId));
      return;
    }
    unpause(botId);
    const tasks = cutOff(botId);
    setCutOff(botId, []);
    const told = tasks.length
      ? ` ${tasks.length === 1 ? "Your worker was" : "Your workers were"} stopped in the middle of ${tasks.map((t) => `"${clip(t, 200)}"`).join(" and ")}; hand ${tasks.length === 1 ? "it" : "them"} back with work if ${tasks.length === 1 ? "it still needs" : "they still need"} doing.`
      : "";
    runManager(botId, message + told, itemId, images, null, false, null, null, answerId, routine, reportRunIds)
      .catch(crashed)
      .finally(() => {
        if (closed) return;
        if (answerId && !paused.has(botId)) {
          const waiting = queued(botId);
          const index = waiting.findIndex((entry) => entry.answerId === answerId);
          if (index >= 0) {
            const pending = waiting[index]!;
            const count = pending.answerRetry?.count ?? 0;
            if (count < MAX_ANSWER_RETRIES) {
              const at = Date.now() + (deps.answerRetryMs ?? BLOCKED_RETRY_MS);
              setQueue(botId, waiting.toSpliced(index, 1, { ...pending, answerRetry: { count: count + 1, at } }));
            } else {
              log.append(
                { type: "queue.changed", botId, queue: waiting.toSpliced(index, 1) },
                {
                  type: "item.added",
                  item: {
                    kind: "error",
                    id: deps.newId(),
                    botId,
                    at: Date.now(),
                    text: pending.answerHarness
                      ? "Chitti couldn't pass your card answer to Astra after retrying. Check the chat before sending it again."
                      : "Chitti couldn't confirm your card answer reached the bot after retrying. Check the chat before sending it again.",
                  },
                },
              );
            }
            if (busy.get(botId)?.status === "failed") settle(botId);
          }
        }
        drain(botId);
      });
  }

  function enter(botId: string, harness: HarnessName, quiet = false): Busy {
    const current = busy.get(botId);
    if (current) {
      if (current.harness !== harness) {
        current.harness = harness;
        if (current.shown) log.append({ type: "turn.started", botId, turnId: current.turnId, harness });
      }
      if (!quiet) show(botId, current);
      return current;
    }
    const fresh: Busy = {
      turnId: deps.newId(),
      harness,
      status: "completed",
      tokens: 0,
      manager: null,
      workers: new Map(),
      shown: false,
      routineRunIds: new Set(),
    };
    busy.set(botId, fresh);
    if (!quiet) show(botId, fresh);
    return fresh;
  }

  function show(botId: string, b: Busy) {
    if (b.shown) return;
    b.shown = true;
    log.append({ type: "turn.started", botId, turnId: b.turnId, harness: b.harness });
  }

  function endRoutineRuns(botId: string, b: Busy, result = b.routineOutcome) {
    if (!b.routineRunIds.size) return;
    const outcome = result ?? { status: "skipped", reason: "The bot was interrupted." };
    log.append(...[...b.routineRunIds].map((id) => ({ type: "routine.run.ended" as const, id, botId, ...outcome })));
    b.routineRunIds.clear();
    b.routineOutcome = undefined;
    b.signalTurn = undefined;
  }

  function recordRoutineStep(botId: string, runs: readonly string[], text: string) {
    if (!runs.length) return;
    const active = busy.get(botId)?.routineRunIds;
    const ids = runs.filter((id) => active?.has(id));
    if (!ids.length) return;
    const summary = routineRunSummary(text);
    if (summary) log.append(...ids.map((id) => ({ type: "routine.run.step" as const, id, summary })));
  }

  function settle(botId: string) {
    const b = busy.get(botId);
    if (!b || b.manager || b.workers.size) return;
    if (
      paused.has(botId) &&
      (queued(botId).some((message) => message.routineRunIds?.some((id) => b.routineRunIds.has(id))) ||
        held(botId).some(
          (report) => typeof report !== "string" && report.routineRunIds.some((id) => b.routineRunIds.has(id)),
        ))
    )
      return;
    endRoutineRuns(botId, b);
    busy.delete(botId);
    if (!paused.has(botId)) deps.leases.releaseAll(botId);
    log.append({ type: "turn.ended", botId, turnId: b.turnId, status: b.status, tokens: b.tokens });
  }

  function stepTrail(botId: string, by: "manager" | "worker", routineRunIds: readonly string[] = []): Trail {
    let current: { id: string; steps: Step[] } | null = null;
    const opened: { id: string; steps: Step[] }[] = [];
    return {
      add(step) {
        recordRoutineStep(botId, routineRunIds, step.title);
        if (current) {
          current.steps.push(step);
          log.append({ type: "steps.updated", botId, itemId: current.id, steps: [...current.steps], open: true });
          return;
        }
        current = { id: deps.newId(), steps: [step] };
        opened.push(current);
        log.append({
          type: "item.added",
          item: { kind: "steps", id: current.id, botId, at: Date.now(), steps: [step], open: true, by },
        });
      },
      split() {
        current = null;
      },
      close() {
        for (const done of opened)
          log.append({ type: "steps.updated", botId, itemId: done.id, steps: done.steps, open: false });
      },
    };
  }

  function claimScreen(botId: string, step: Step) {
    if (step.kind !== "browse" || step.title !== "Used the Mac") return;
    const grant = deps.leases.acquire(APPS, botId);
    if (grant.ok) return;
    waitForMac(botId, grant.heldBy, APPS);
    abortAll(botId);
  }

  function abortAll(botId: string) {
    const b = busy.get(botId);
    b?.manager?.controller.abort();
    const running = [...(b?.workers.values() ?? [])].filter((w) => !w.controller.signal.aborted);
    if (running.length) setCutOff(botId, [...cutOff(botId), ...running.map((w) => w.task)]);
    for (const w of running) w.controller.abort();
  }

  function recordLimits(fresh: Limits) {
    limits[fresh.harness] = fresh;
    deps.onLimits?.(fresh);
  }

  function markLimited(harness: HarnessName) {
    limits[harness] = { harness, windows: [], blocked: true, at: Date.now() };
  }

  async function runManager(
    botId: string,
    message: Message,
    itemId: string | null,
    images: string[],
    forced: HarnessName | null,
    fresh: boolean,
    reserved: Manager | null = null,
    timing: ReturnType<typeof startReply> | null = null,
    answerId?: string,
    routine?: RunRequest,
    reportRunIds?: string[],
  ): Promise<void> {
    const s = log.state().bots[botId];
    if (!s) return;
    const nowAtStart = Date.now();
    const startedAt = performance.now();
    const pendingAnswer = answerId ? queued(botId).find((entry) => entry.answerId === answerId) : undefined;
    const managerHarnesses = available.filter((name) => (unavailableUntil[name] ?? 0) <= nowAtStart);
    const harness =
      forced ?? (harnesses.codex && pendingAnswer?.answerHarness) ?? pickManager(limits, managerHarnesses, nowAtStart);
    const owns = () =>
      reserved
        ? busy.get(botId)?.manager === reserved && !reserved.controller.signal.aborted
        : typeof message === "string"
          ? !busy.get(botId)?.manager
          : !busy.has(botId);
    const giveUp = () => {
      const b = busy.get(botId);
      if (reserved && b?.manager === reserved) b.manager = null;
    };
    const previous = s.sessions[harness];
    const session = fresh
      ? null
      : harness === "codex"
        ? (astraSessions.get(botId) ?? null)
        : (previous?.session ?? null);
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const earlier = s.items.filter((i) => i.id !== itemId);
    const source = itemId ? s.items.findLast((item) => item.id === itemId && item.kind === "user") : null;
    const reply = timing ?? (source ? startReply(source.id, source.at, nowAtStart, startedAt) : null);
    const role =
      managerInstructions(s.bot, cwd) +
      (harness === "codex"
        ? "\nYou are Astra, managing while Claude is unavailable. Use Sol workers for real work. Do not start Opus workers while Claude is unavailable."
        : "");
    const instructions = role + memoryBlock(log.state(), botId) + (session ? "" : handoff(earlier));
    const now = seenNow(log.state(), botId);
    const note = session
      ? catchUp(log.state(), botId, seen.get(session)) + (s.harness && s.harness !== harness ? handoff(earlier) : "")
      : "";

    const doesWork = !workerReady(limits, available, Date.now());
    const signalTurn = typeof message === "string" ? null : message;
    const opened = signalTurn && deps.browser && doesWork ? await deps.browser(botId).catch(() => null) : null;
    if (!owns()) {
      giveUp();
      if (typeof message === "string" && !answerId && (!routine || !reserved))
        queue(botId, message, itemId, images, routine, reportRunIds);
      return;
    }
    const previousRuns = signalTurn?.runIds() ?? [];
    const built = typeof message === "string" ? message : message.text(forced !== null || fresh);
    if (built === null) {
      giveUp();
      return;
    }
    const text = built;
    const label = signalTurn?.label() ?? (routine ? { routine: routine.title } : null);
    const b = enter(botId, harness, signalTurn !== null);
    if (!reserved) b.stopped = false;
    if (routine && !reserved) {
      const id = deps.newId();
      log.append({ type: "routine.run.started", id, botId, ...routine });
      b.routineRunIds.add(id);
    }
    for (const id of previousRuns) b.routineRunIds.delete(id);
    for (const id of signalTurn?.runIds() ?? []) b.routineRunIds.add(id);
    if (signalTurn) b.signalTurn = signalTurn;
    const routineRunIds =
      signalTurn?.runIds() ??
      (routine ? [...b.routineRunIds] : (reportRunIds ?? []).filter((id) => b.routineRunIds.has(id)));
    if (b.shown && log.state().bots[botId]?.turn?.stopped)
      log.append({ type: "turn.started", botId, turnId: b.turnId, harness });
    const manager: Manager = {
      harness,
      session,
      controller: reserved?.controller ?? new AbortController(),
      routineRunIds,
    };
    b.manager = manager;
    let accepted = false;
    let answerAccepted = false;
    const acceptAnswer = () => {
      if (!answerId || answerAccepted || closed) return;
      answerAccepted = true;
      acknowledgeAnswer(botId, answerId);
    };
    let labelNext = true;
    const trail = stepTrail(botId, "manager", routineRunIds);
    const liveIds = new Map<string, string>();
    const itemFor = (raw: string) => {
      let id = liveIds.get(raw);
      if (!id) {
        id = deps.newId();
        liveIds.set(raw, id);
      }
      return id;
    };
    let context: Context | null = null;
    let firstTextAt: number | null = null;
    let firstStream: { id: string; timing: ReplyTiming } | null = null;

    const browser = signalTurn ? opened : deps.browser && doesWork ? await deps.browser(botId).catch(() => null) : null;
    const harnessAt = performance.now();
    const result: TurnResult = await harnesses[harness]!.run(
      {
        session,
        cwd,
        instructions,
        text:
          text +
          note +
          (forced === "codex"
            ? "\nClaude stopped during this request. Check chat_history and the current state before continuing; do not repeat actions that already succeeded."
            : ""),
        ...(harness === "codex" ? { model: "gpt-6-astra" } : {}),
        images,
        ...(answerId ? { answerId } : {}),
        tools: deps.tools(botId, "manager"),
        browser,
        signal: manager.controller.signal,
      },
      (event) => {
        accepted = true;
        switch (event.type) {
          case "accepted":
            acceptAnswer();
            return;
          case "session": {
            manager.session = event.session;
            if (harness === "codex") {
              astraSessions.set(botId, event.session);
              return;
            }
            const reason = sessionReason(log.state().bots[botId]?.sessions[harness]);
            log.append({ type: "session.started", botId, harness, session: event.session, reason });
            return;
          }
          case "text": {
            if (reply && !event.done && event.text.trim()) firstTextAt ??= performance.now();
            const id = itemFor(event.itemId);
            if (!event.done) {
              const text = liveWithoutTags(event.text);
              if (mayBecomeQuiet(text)) return;
              show(botId, b);
              if (reply && text.trim() && firstTextAt !== null && !firstStream) {
                const measured = reply.firstStream(harnessAt, firstTextAt);
                if (measured) firstStream = { id, timing: measured };
              }
              deps.live({ botId, itemId: id, text, ...(id === firstStream?.id ? { timing: firstStream.timing } : {}) });
              return;
            }
            trail.split();
            if (isQuiet(withoutTags(event.text))) {
              deps.live({ botId, itemId: id, text: null });
              return;
            }
            show(botId, b);
            const labelled = labelNext && !manager.heardHim ? (label ?? {}) : {};
            labelNext = false;
            recordRoutineStep(botId, routineRunIds, withoutTags(event.text));
            log.append({
              type: "item.added",
              item: { kind: "bot", id, botId, at: Date.now(), text: withoutTags(event.text), harness, ...labelled },
            });
            deps.live({ botId, itemId: id, text: null });
            return;
          }
          case "step":
            claimScreen(botId, event.step);
            trail.add(event.step);
            return;
          case "limits":
            recordLimits(event.limits);
            return;
          case "context":
            context = { usedTokens: event.usedTokens, windowTokens: event.windowTokens };
            b.tokens += event.usedTokens;
            return;
        }
      },
    ).catch((error: unknown) => ({
      session: manager.session ?? "",
      status: manager.controller.signal.aborted ? ("interrupted" as const) : ("failed" as const),
      error: error instanceof Error ? error.message : String(error),
    }));

    if (result.status === "completed") acceptAnswer();
    b.manager = null;
    b.status = b.stopped ? "interrupted" : result.status;
    if (result.status !== "failed" && result.session) seen.set(result.session, now);
    if (harness === "claude" && result.status !== "failed") compactWhenIdle(botId);
    for (const [, id] of liveIds) deps.live({ botId, itemId: id, text: null });
    trail.close();
    const usage = context as Context | null;
    if (usage && harness === "claude" && log.state().bots[botId]?.sessions[harness])
      log.append({ type: "session.usage", botId, harness, ...usage });

    if (b.stopped || result.status === "interrupted") {
      if (!accepted) signalTurn?.putBack(true, !b.stopped);
      signalTurn?.done();
      if (routineRunIds.length && b.routineOutcome?.status !== "failed")
        b.routineOutcome = { status: "skipped", reason: "The bot was interrupted." };
      return;
    }
    if (result.status === "completed") {
      signalTurn?.done();
      if (routineRunIds.length && b.routineOutcome?.status !== "failed")
        b.routineOutcome = { status: "done", reason: "The bot finished the run." };
      return;
    }
    const retry = (nextForced: HarnessName, nextFresh: boolean) => {
      recordRoutineStep(botId, routineRunIds, "Retrying the model call.");
      signalTurn?.putBack(true, true);
      const reservation: Manager = { harness: nextForced, session: null, controller: new AbortController() };
      b.manager = reservation;
      return runManager(
        botId,
        message,
        itemId,
        images,
        nextForced,
        nextFresh,
        reservation,
        reply,
        answerId,
        routine,
        reportRunIds,
      );
    };
    if (result.error && LIMIT_ERROR.test(result.error)) {
      markLimited(harness);
    }
    if (!answerAccepted && !fresh && session && lostSession(result.error)) {
      deps.report?.(`${botId}: ${NAMES[harness]} session ${session} is gone (${result.error}); starting a new one`);
      return retry(harness, true);
    }
    if (harness === "claude" && !manager.controller.signal.aborted && workerReady(limits, available, Date.now())) {
      unavailableUntil.claude = Date.now() + BLOCKED_RETRY_MS;
      deps.report?.(`${botId}: Claude failed; continuing with Astra`);
      if (answerAccepted && pendingAnswer)
        setQueue(botId, [{ ...pendingAnswer, answerHarness: "codex" }, ...queued(botId)]);
      return retry("codex", false);
    }
    if (routineRunIds.length)
      b.routineOutcome = {
        status: "failed",
        reason:
          result.error && LIMIT_ERROR.test(result.error)
            ? "The bot reached its usage limit."
            : "The model call failed.",
      };
    signalTurn?.putBack(false, false);
    signalTurn?.done();
    if (pendingAnswer && !answerAccepted) return;
    show(botId, b);
    log.append({
      type: "item.added",
      item: {
        kind: "error",
        id: deps.newId(),
        botId,
        at: Date.now(),
        text: `${harness === "codex" ? "Astra" : NAMES[harness]} stopped: ${result.error ?? "unknown error"}`,
      },
    });
  }

  function compactWhenIdle(botId: string) {
    clearTimeout(idleTimers.get(botId));
    idleTimers.set(
      botId,
      setTimeout(() => {
        idleTimers.delete(botId);
        compactIdle(botId);
      }, deps.compactAfterMs ?? IDLE_COMPACT_MS),
    );
  }

  function compactIdle(botId: string) {
    const s = log.state().bots[botId];
    const claude = harnesses.claude;
    const session = s?.sessions.claude;
    if (!s || !claude || !session || busy.has(botId) || paused.has(botId) || compacting.has(botId)) return;
    if (session.usedTokens < IDLE_COMPACT_MIN_TOKENS || atLimit(limits.claude, Date.now())) return;
    const controller = new AbortController();
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const browser =
      deps.browser && !workerReady(limits, available, Date.now())
        ? deps.browser(botId).catch(() => null)
        : Promise.resolve(null);
    const done = browser
      .then((browser) =>
        claude.run(
          {
            session: session.session,
            cwd,
            instructions: managerInstructions(s.bot, cwd) + memoryBlock(log.state(), botId),
            text: "/compact",
            images: [],
            tools: deps.tools(botId, "manager"),
            browser,
            signal: controller.signal,
          },
          (event) => {
            if (event.type === "limits") recordLimits(event.limits);
          },
        ),
      )
      .then((result) =>
        deps.report?.(
          `${botId}: compacted idle Opus session at ${session.usedTokens} tokens before its cache expired: ${result.status}${result.error ? ` (${result.error})` : ""}`,
        ),
      )
      .catch((error) => deps.report?.(`${botId}: idle compaction crashed: ${error}`))
      .finally(() => compacting.delete(botId));
    compacting.set(botId, { controller, done });
  }

  function unavailable(kind: WorkerKind, now: number): string | null {
    if (kind === "sol") {
      if (!harnesses.codex)
        return "Sol isn't set up on this Mac. Do this yourself with chitti_chrome and your other tools.";
      if (workerReady(limits, available, now)) return null;
      const until = limitEndsAt(limits.codex, now);
      const when = until
        ? ` until ${new Date(until).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`
        : "";
      return `Sol is at its usage limit${when}. Do this yourself with chitti_chrome and your other tools.`;
    }
    if (!harnesses.claude) return "There's no Opus worker on this Mac. Hand it to Sol instead.";
    if (atLimit(limits.claude, now) || (unavailableUntil.claude ?? 0) > now)
      return "Opus is unavailable, so there's no Opus worker right now. Hand it to Sol instead.";
    return null;
  }

  function threadOf(botId: string, name: string): string | null {
    if (name === MAIN_WORKER) return log.state().bots[botId]?.sessions.codex?.session ?? null;
    return sideThreads.get(botId)?.get(name) ?? null;
  }

  async function work(botId: string, request: WorkRequest): Promise<string> {
    const { task } = request;
    const named = request.worker?.trim().toLowerCase() || null;
    const b0 = busy.get(botId);
    const running = b0?.workers.get(named ?? "");
    if (named && running) {
      const steered = running.session
        ? await harnesses[WORKER_HARNESS[running.kind]]!.steer(running.session, `Update from the manager: ${task}`, [])
        : false;
      if (!steered)
        return `${workerLabel(named)} is wrapping up its current task and couldn't take an update. Send it again after its report arrives.`;
      running.trail.add({ kind: "think", title: `Passed on: ${clip(task)}` });
      return `Passed to ${workerLabel(named)} while it works. Its report still comes to you when it's done.`;
    }
    const kind = named ? workerKind(named) : (request.model ?? "sol");
    if (!kind) return `There's no worker named "${named}". Workers are sol, sol-2, sol-3, opus, opus-2 and opus-3.`;
    if (request.model && request.model !== kind)
      return `${named} is a ${kind} worker; leave out model, or leave out worker to start a new ${request.model} one.`;
    const blocked = unavailable(kind, Date.now());
    if (blocked) return blocked;
    const busyNames = [...(b0?.workers.keys() ?? [])];
    const name = named ?? freeWorker(kind, busyNames);
    if (!name || (named && busyNames.length >= MAX_WORKERS)) {
      const list = busyNames.map((n) => `${n} (${clip(b0!.workers.get(n)!.task, 60)})`).join(", ");
      return `You already have ${MAX_WORKERS} workers running: ${list}. Wait for a report, pass an update to one with worker, or stop one with stop_work.`;
    }
    const b = b0 ?? enter(botId, "claude");
    startWorker(botId, b, name, kind, task);
    const others = busyNames.length
      ? ` ${busyNames.length === 1 ? `${workerLabel(busyNames[0]!)} is` : `${busyNames.map(workerLabel).join(" and ")} are`} still working too.`
      : "";
    return `${workerLabel(name)} is on it. Its report comes back to you as a message starting with ${workerTag(name)}; to pass it an update, call work with worker "${name}".${others} If the wait will be noticeable, tell Kausthubh it's underway in a few words; then end your turn without waiting.`;
  }

  function startWorker(botId: string, b: Busy, name: string, kind: WorkerKind, task: string) {
    const routineRunIds = [...(b.manager?.routineRunIds ?? [])];
    const worker: Worker = {
      id: deps.newId(),
      name,
      kind,
      task,
      session: threadOf(botId, name),
      controller: new AbortController(),
      trail: stepTrail(botId, "worker", routineRunIds),
      quiet: false,
    };
    b.workers.set(name, worker);
    worker.trail.add({ kind: "tool", title: `Asked ${workerLabel(name)}: ${clip(task, 44)}` });
    log.append({ type: "work.started", botId, workId: worker.id, task, worker: name, harness: WORKER_HARNESS[kind] });
    runWorker(botId, b, worker)
      .catch((error) => {
        deps.report?.(`${workerLabel(name)} for ${botId} crashed: ${error instanceof Error ? error.stack : error}`);
        return {
          report: `${workerTag(name)} Failed: ${error instanceof Error ? error.message : String(error)}`,
          status: "failed" as const,
        };
      })
      .then((done) => {
        if (b.workers.get(name) === worker) b.workers.delete(name);
        const pausing = paused.has(botId);
        if (done && !worker.quiet && (!pausing || done.status !== "interrupted")) {
          if (pausing) finishedAnyway(botId, worker.task);
          const ids = routineRunIds.filter((id) => b.routineRunIds.has(id));
          const report = ids.length ? { text: done.report, routineRunIds: ids } : done.report;
          setHeld(botId, [...held(botId), report]);
        }
        const still = [...b.workers.values()].some((w) => !w.quiet);
        if (still && held(botId).length) holdReports(botId, b);
        else if (!deliverReports(botId)) drain(botId);
      });
  }

  function holdReports(botId: string, b: Busy) {
    if (holdTimers.has(botId)) return;
    holdTimers.set(
      botId,
      setTimeout(() => {
        holdTimers.delete(botId);
        const still = [...b.workers.values()].filter((w) => !w.quiet);
        const note = still.length
          ? `\n\n(Still working: ${still.map((w) => `${workerLabel(w.name)} on "${clip(w.task, 80)}"`).join("; ")}. Their reports come to you when they finish.)`
          : "";
        if (!deliverReports(botId, note)) drain(botId);
      }, deps.holdReportsMs ?? HOLD_REPORTS_MS),
    );
  }

  function takeReports(botId: string): QueuedMessage[] {
    clearTimeout(holdTimers.get(botId));
    holdTimers.delete(botId);
    const reports = held(botId);
    setHeld(botId, []);
    const messages: QueuedMessage[] = [];
    for (const report of reports) {
      const text = typeof report === "string" ? report : report.text;
      const ids = typeof report === "string" ? undefined : report.routineRunIds;
      const previous = messages.at(-1);
      if (previous && previous.routineRunIds?.join(",") === ids?.join(",")) previous.text += `\n\n${text}`;
      else messages.push({ text, itemId: null, images: [], ...(ids ? { routineRunIds: ids } : {}) });
    }
    return messages;
  }

  function queueReports(botId: string, reports: QueuedMessage[]) {
    if (!reports.length) return;
    setQueue(botId, [
      ...reports.filter((report) => report.routineRunIds),
      ...queued(botId),
      ...reports.filter((report) => !report.routineRunIds),
    ]);
  }

  function deliverReports(botId: string, note = ""): boolean {
    if (paused.has(botId) || !held(botId).length) return false;
    const reports = takeReports(botId);
    reports[reports.length - 1]!.text += note;
    if (reports.some((report) => report.routineRunIds)) {
      queueReports(botId, reports);
      drain(botId);
    } else send(botId, reports[0]!.text);
    return true;
  }

  function rememberThread(botId: string, worker: Worker, session: string) {
    worker.session = session;
    if (worker.name === MAIN_WORKER) {
      const reason = sessionReason(log.state().bots[botId]?.sessions.codex);
      log.append({ type: "session.started", botId, harness: "codex", session, reason });
      return;
    }
    const threads = sideThreads.get(botId) ?? new Map<string, string>();
    threads.set(worker.name, session);
    sideThreads.set(botId, threads);
  }

  async function runWorker(botId: string, b: Busy, worker: Worker): Promise<WorkerDone | null> {
    const s = log.state().bots[botId];
    if (!s) return null;
    const harness = WORKER_HARNESS[worker.kind];
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const instructions = workerInstructions(s.bot, cwd, worker.name) + memoryBlock(log.state(), botId);
    const now = seenNow(log.state(), botId);
    const note = worker.session ? catchUp(log.state(), botId, seen.get(worker.session)) : "";
    const browser = deps.browser ? await deps.browser(botId).catch(() => null) : null;
    let final = "";
    let context: Context | null = null;
    let tokens = 0;
    const result: TurnResult = await harnesses[harness]!.run(
      {
        session: worker.session,
        cwd,
        instructions,
        text: worker.task + note,
        images: [],
        tools: deps.tools(botId, "worker"),
        browser,
        signal: worker.controller.signal,
      },
      (event) => {
        switch (event.type) {
          case "session":
            rememberThread(botId, worker, event.session);
            return;
          case "text":
            if (event.done) final = event.text.trim();
            return;
          case "step":
            claimScreen(botId, event.step);
            worker.trail.add(event.step);
            return;
          case "limits":
            recordLimits(event.limits);
            return;
          case "context":
            context = { usedTokens: event.usedTokens, windowTokens: event.windowTokens };
            tokens += event.usedTokens;
            return;
        }
      },
    ).catch((error: unknown) => ({
      session: worker.session ?? "",
      status: worker.controller.signal.aborted ? ("interrupted" as const) : ("failed" as const),
      error: error instanceof Error ? error.message : String(error),
    }));

    worker.trail.close();
    if (result.status !== "failed" && result.session) seen.set(result.session, now);
    const usage = context as Context | null;
    if (usage && worker.name === MAIN_WORKER && log.state().bots[botId]?.sessions.codex)
      log.append({ type: "session.usage", botId, harness: "codex", ...usage });
    b.tokens += tokens;
    log.append({ type: "work.ended", botId, workId: worker.id, status: result.status, tokens });

    const head = `${workerTag(worker.name)} On "${clip(worker.task, 160)}":`;
    const { status } = result;
    if (status === "completed") return { report: `${head}\n${final || "Finished without writing a report."}`, status };
    if (status === "interrupted") return { report: `${head}\nStopped before finishing.`, status };
    if (result.error && LIMIT_ERROR.test(result.error)) {
      markLimited(harness);
      return {
        report: `${head}\nHit its usage limit before finishing (${result.error}). ${
          worker.kind === "sol"
            ? "Do the rest yourself with chitti_chrome and your other tools."
            : "Hand the rest to Sol."
        }`,
        status,
      };
    }
    if (worker.session && worker.name !== MAIN_WORKER && lostSession(result.error))
      sideThreads.get(botId)?.delete(worker.name);
    return { report: `${head}\nFailed: ${result.error ?? "unknown error"}`, status };
  }

  function stopWork(botId: string, name?: string): string {
    const working = [...(busy.get(botId)?.workers.values() ?? [])].filter((w) => !w.quiet);
    if (!working.length) return "No worker is working on anything.";
    const named = name?.trim().toLowerCase();
    const chosen = named ? working.filter((w) => w.name === named) : working;
    if (!chosen.length)
      return `${workerLabel(named!)} isn't working on anything. Running: ${working.map((w) => w.name).join(", ")}.`;
    for (const worker of chosen) {
      worker.quiet = true;
      worker.controller.abort();
    }
    return `Stopped ${chosen.map((w) => workerLabel(w.name)).join(" and ")}.`;
  }

  function waitForMac(botId: string, holder: string, resource: string, wake = true) {
    const mac = resource === APPS || resource === DESKTOP;
    const blocker = holder === "you" && mac ? DESKTOP : resource;
    const pause = paused.get(botId) ?? { waitingFor: new Map<string, string>(), human: null, wake: false };
    if (pause.waitingFor.has(blocker)) return;
    const reason =
      holder !== "you"
        ? `waiting for ${holder} to finish with the Mac's apps`
        : mac
          ? "paused while you have the Mac"
          : "paused while you have its browser";
    pause.waitingFor.set(blocker, reason);
    if (holder === "you") pause.human = mac ? "mac" : (pause.human ?? "browser");
    pause.wake ||= wake;
    paused.set(botId, pause);
    log.append({ type: "bot.paused", botId, reason });
    deps.leases.whenFree(blocker, () => resume(botId, blocker));
  }

  function resume(botId: string, blocker: string) {
    setTimeout(() => {
      const pause = paused.get(botId);
      if (!pause?.waitingFor.has(blocker)) return;
      const holder = log.state().leases[blocker]?.holder;
      if (holder && holder !== botId) {
        deps.leases.whenFree(blocker, () => resume(botId, blocker));
        return;
      }
      pause.waitingFor.delete(blocker);
      const still = [...pause.waitingFor.values()].at(-1);
      if (still) {
        log.append({ type: "bot.paused", botId, reason: still });
        return;
      }
      unpause(botId);
      const reports = takeReports(botId);
      if (queued(botId).length) {
        queueReports(botId, reports);
        drain(botId);
        return;
      }
      const back = !pause.wake
        ? ""
        : pause.human === null
          ? "The Mac's apps are free now. Continue where you left off."
          : pause.human === "mac"
            ? "Kausthubh had the Mac for a while and has given it back. Look at the screen again before you act, then continue where you left off."
            : "Kausthubh had your browser for a while and has given it back. Look at the page again before you act, then continue where you left off.";
      if (reports.some((report) => report.routineRunIds)) {
        const last = reports.at(-1)!;
        if (back) last.text += `\n\n${back}`;
        queueReports(botId, reports);
        drain(botId);
        return;
      }
      const message = [reports[0]?.text, back].filter(Boolean).join("\n\n");
      if (message) send(botId, message);
    }, 0);
  }

  async function workerThread(botId: string): Promise<VoiceThread> {
    const s = log.state().bots[botId];
    if (!s) throw new Error(`There's no bot named ${botId}.`);
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const browser = deps.browser ? await deps.browser(botId).catch(() => null) : null;
    return {
      session: s.sessions.codex?.session ?? null,
      cwd,
      instructions: workerInstructions(s.bot, cwd) + memoryBlock(log.state(), botId),
      tools: deps.tools(botId, "worker"),
      browser,
    };
  }

  return {
    send,
    runRoutine(botId: string, routine: RunRequest, text: string) {
      return send(botId, text, null, [], routine);
    },
    work,
    stopWork,
    workerThread,
    trail: (botId: string) => stepTrail(botId, "worker"),
    pauseForHuman(botId: string, resource = DESKTOP) {
      waitForMac(botId, "you", resource, busy.has(botId) && !log.state().bots[botId]?.turn?.stopped);
      deps.leases.releaseAll(botId);
      abortAll(botId);
    },
    isPaused: (botId: string) => paused.has(botId),
    stop(botId: string) {
      clearTimeout(answerRetries.get(botId));
      answerRetries.delete(botId);
      setQueue(botId, []);
      setHeld(botId, []);
      clearTimeout(holdTimers.get(botId));
      holdTimers.delete(botId);
      const pause = paused.get(botId);
      if (pause) pause.wake = false;
      const b = busy.get(botId);
      if (b) {
        b.stopped = true;
        b.signalTurn?.stop();
        endRoutineRuns(botId, b, { status: "skipped", reason: "You stopped the run." });
        log.append({ type: "turn.stopped", botId, turnId: b.turnId });
      }
      b?.manager?.controller.abort();
      for (const w of b?.workers.values() ?? []) {
        w.quiet = true;
        w.controller.abort();
      }
    },
    isRunning: (botId: string) => busy.has(botId),
    pickUp(botId: string) {
      queueReports(botId, takeReports(botId));
      drain(botId);
    },
    async close() {
      closed = true;
      for (const timer of answerRetries.values()) clearTimeout(timer);
      answerRetries.clear();
      for (const timer of idleTimers.values()) clearTimeout(timer);
      idleTimers.clear();
      for (const timer of holdTimers.values()) clearTimeout(timer);
      holdTimers.clear();
      for (const compaction of compacting.values()) compaction.controller.abort();
      await Promise.all([...compacting.values()].map((compaction) => compaction.done));
    },
    limits: () => ({ ...limits }),
    async refreshLimits() {
      for (const name of available) {
        const fresh = await harnesses[name]!.limits().catch(() => null);
        if (fresh) recordLimits(fresh);
      }
      return { ...limits };
    },
  };
}
