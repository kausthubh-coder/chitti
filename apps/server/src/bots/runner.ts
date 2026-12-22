import { homedir } from "node:os";
import { nameOf } from "@chitti/core/bots.logic";
import {
  APPS,
  type Bot,
  CHAT_ORIGIN,
  type ChatItem,
  DESKTOP,
  type EventBody,
  type HarnessName,
  type Live,
  type QueuedMessage,
  type ReplyTiming,
  type RunOrigin,
  type Step,
  type Subscription,
  type ThreadState,
  type WorkerReport,
} from "@chitti/core/protocol";
import { ruleForOrigin } from "@chitti/core/rules.logic";
import { screenAccessOf, scriptGrantOf } from "@chitti/core/screenAccess.logic";
import { isQuiet, mayBecomeQuiet } from "@chitti/core/signals.logic";
import { subscriptionsOf } from "@chitti/core/subscriptions.logic";
import { relayOnly } from "../calls/calls.logic.ts";
import type { VoiceThread } from "../calls/voice.ts";
import { liveWithoutTags, withoutTags } from "../chat/chat.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import {
  type Harness,
  HarnessError,
  type Limits,
  type ToolServer,
  type TurnFailure,
  type TurnResult,
} from "../harness/harness.ts";
import type { Leases } from "../leases/leases.ts";
import { memoryBlock, taskMemory } from "../memory/memory.logic.ts";
import { type RunOutcome, type RunRequest, routineRunSummary } from "../routines/history.ts";
import { interruptedScreenRuns } from "../screen/screenRuns.ts";
import type { ToolRole } from "../tools/gateway.ts";
import type { Ledger } from "../usage/ledger.ts";
import { startReply } from "../usage/timings.logic.ts";
import {
  type Access,
  BLOCKED_RETRY_MS,
  failureFrom,
  limitEndsAt,
  readyAt,
  selectCrew,
  selectWorker,
} from "./crew.logic.ts";
import { botFolder, ensureBotFolder, installedSkillInvocation, recentFiles } from "./folders.ts";
import { handoff, type Tab } from "./handoff.logic.ts";
import { managerInstructions, workerInstructions } from "./instructions.logic.ts";
import { checkedScriptGrant } from "./scriptAccess.ts";
import {
  catchUp,
  codingNote,
  IDLE_COMPACT_MIN_TOKENS,
  IDLE_COMPACT_MS,
  jobOpen,
  type Seen,
  seenNow,
  sessionReason,
} from "./session.logic.ts";
import {
  freeWorker,
  MAIN_WORKER,
  MANAGER_THREAD,
  WORKER_HARNESS,
  type WorkerKind,
  type WorkType,
  workerKind,
  workerLabel,
  workerTag,
} from "./workers.logic.ts";

export type RunnerDeps = {
  manager?: "opus" | "astra";
  log: EventLog;
  leases: Leases;
  harnesses: Readonly<Record<string, Harness>>;
  tools: (botId: string, role: ToolRole, worker?: string) => ToolServer;
  browser?: (botId: string) => Promise<{ socket: string } | null>;
  browserHost?: (botId: string) => Promise<string | null>;
  tabs?: (botId: string) => Promise<Tab[]>;
  home: string;
  sharedSkills: string | null;
  newId: () => string;
  live: (live: Live | { botId: string; itemId: string; text: null }) => void;
  report?: (line: string) => void;
  watching?: (botId: string) => boolean;
  onLimits?: (subscription: string, limits: Limits) => void;
  availability?: Pick<Ledger, "availability" | "saveAvailability">;
  compactAfterMs?: number;
  holdReportsMs?: number;
  answerRetryMs?: number;
};

export const HOLD_REPORTS_MS = 2 * 60_000;
const MAX_ANSWER_RETRIES = 2;

type Trail = {
  add: (step: Step, pendingBrowserId?: string) => void;
  browserFinished: (itemId: string) => void;
  close: () => void;
};

type Attempt = { subscription: string; session: string | null };

type Manager = {
  seen?: Seen;
  privateToChat?: boolean;
  messageId?: string;
  postSaidSoFar?: () => void;
  voiceRequestId?: string;
  replayVoiceRequestId?: string;
  subscription: Subscription;
  session: string | null;
  controller: AbortController;
  reports: Set<{ text: string; reportId?: string; accepted?: boolean }>;
  computer?: boolean;
  updates?: Set<QueuedMessage>;
  steering?: Promise<void>;
  reportId?: string;
  heardHim?: true;
  steeredItemIds?: string[];
  routineRunIds?: readonly string[];
};

type Worker = {
  voiceRequestId?: string;
  id: string;
  name: string;
  kind: WorkerKind;
  task: string;
  session: string | null;
  controller: AbortController;
  trail: Trail;
  quiet: boolean;
  moved?: true;
  revision: number;
  resources: Set<string>;
  briefs: Set<string>;
};

type WorkerAttempt = { result: TurnResult; final: string; tokens: number; login: string | null };

type Busy = {
  turnId: string;
  origin: RunOrigin;
  subscription: Subscription;
  status: TurnResult["status"];
  tokens: number;
  manager: Manager | null;
  workers: Map<string, Worker>;
  workerResources: Map<string, Set<string>>;
  shown: boolean;
  routineRunIds: Set<string>;
  ranRoutine?: true;
  routineOutcome?: RunOutcome;
  postedForRuns: Set<string>;
  failureItemId?: string;
  signalTurn?: SignalTurn;
  stopped?: boolean;
};

export type SignalTurn = {
  text: (retrying: boolean) => string | null;
  label: () => { routine: string; routines?: string[] } | null;
  runIds: () => string[];
  origin: () => RunOrigin | null;
  putBack: (retrying: boolean, includeWebhooks: boolean) => void;
  stop: () => void;
  done: () => void;
};

export type Message = string | SignalTurn;

export type WorkRequest = {
  task: string;
  label?: string;
  worker?: string;
  model?: WorkerKind;
  workType?: WorkType;
  independent?: boolean;
  resources?: string[];
};

type Context = { usedTokens: number; windowTokens: number | null };

type Pause = { waitingFor: Map<string, string>; human: "mac" | "browser" | null; wake: boolean; origin: RunOrigin };

export function originKey(origin: RunOrigin): string {
  switch (origin.type) {
    case "chat":
      return "chat";
    case "routine":
      return `routine:${origin.routineId}`;
    case "signal":
      return `signal:${origin.kind}:${origin.signalId}`;
    case "handoff":
      return origin.messageOnly ? `note:${origin.fromBotId}` : `handoff:${origin.fromBotId}`;
    case "card":
      return `card:${origin.cardId}`;
  }
}

function canContinue(turn: Busy, origin: RunOrigin): boolean {
  const attended = turn.origin.type === "chat" || turn.origin.type === "card";
  return (
    originKey(turn.origin) === originKey(origin) ||
    (attended && (origin.type === "chat" || origin.type === "card")) ||
    (turn.workers.size > 0 && origin.type === "chat")
  );
}

function routineOrigin(routine: RunRequest): RunOrigin {
  return { type: "routine", routineId: routine.routineId, title: routine.title };
}

function queuedOrigin(message: QueuedMessage, active?: RunOrigin): RunOrigin {
  return (
    message.origin ??
    (message.routine ? routineOrigin(message.routine) : undefined) ??
    (message.answerId?.startsWith("card:") ? { type: "card", cardId: message.answerId.slice(5) } : undefined) ??
    (message.workerReport ? active : undefined) ??
    CHAT_ORIGIN
  );
}

type WorkerDone = { report: string; status: TurnResult["status"]; event: Extract<EventBody, { type: "work.ended" }> };

type ManagerWait = { at: number | null; timer: ReturnType<typeof setTimeout> | null };

const clip = (text: string, max = 70) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export type Runner = ReturnType<typeof createRunner>;

const scriptsOf = (bot: Bot) => checkedScriptGrant(scriptGrantOf(screenAccessOf(bot)), homedir());

export function createRunner(deps: RunnerDeps) {
  const { log, harnesses } = deps;
  const busy = new Map<string, Busy>();
  const subscriptions = () => subscriptionsOf(log.state()).filter(({ id }) => harnesses[id]);
  const access: Record<string, Access> = {};
  const accessOf = (id: string): Access => {
    const saved = access[id] ? null : deps.availability?.availability(id);
    access[id] ??= { limits: saved?.limits ?? null, downUntil: saved?.until ?? 0, signedIn: null };
    return access[id];
  };
  const crew = (botId?: string, now = Date.now()) => {
    const available = subscriptions();
    const current = Object.fromEntries(available.map(({ id }) => [id, accessOf(id)]));
    const preferred = botId ? log.state().bots[botId]?.bot.models?.manager : undefined;
    return selectCrew(available, current, now, preferred ?? deps.manager);
  };
  const chooseWorker = (botId: string, type?: WorkType, requested?: WorkerKind, able?: readonly WorkerKind[]) => {
    const { workers, logins } = crew(botId);
    const limits = {
      claude: logins.claude && accessOf(logins.claude.id).limits,
      codex: logins.codex && accessOf(logins.codex.id).limits,
    };
    const preference = type && log.state().bots[botId]?.bot.models?.[type];
    return selectWorker(able ?? workers, requested, type, limits, Date.now(), preference);
  };
  const managerComputer = (subscription: string, bot: Bot) =>
    harnesses[subscription]?.computerUse === true && bot.screenAccess?.mac !== false;
  const lastAttempts = new Map<string, Attempt[]>();
  const paused = new Map<string, Pause>();
  const holdTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const seen = new Map<string, Seen>();
  const idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const answerRetries = new Map<string, ReturnType<typeof setTimeout>>();
  const managerWaits = new Map<string, ManagerWait>();
  const deferredSignals = new Map<string, SignalTurn>();
  const signalsWithSteeredMessages = new WeakSet<SignalTurn>();
  const cutOffMessages = new Map<string, string[]>();
  const privateNextTurn = new Set<string>();
  let closed = false;
  const compacting = new Map<string, { controller: AbortController; done: Promise<void> }>();

  const queued = (botId: string): QueuedMessage[] => log.state().bots[botId]?.queue ?? [];

  function setQueue(botId: string, queue: QueuedMessage[]) {
    if (!log.state().bots[botId] || (!queue.length && !queued(botId).length)) return;
    log.append({ type: "queue.changed", botId, queue });
  }

  function beginReport(botId: string, id: string) {
    const queue = queued(botId);
    const index = queue.findIndex((entry) => entry.reportId === id);
    const message = queue[index];
    if (!message || message.resume) return;
    setQueue(botId, queue.toSpliced(index, 1, { ...message, resume: true }));
  }

  function retainCorrection(botId: string, reportId: string, input: QueuedMessage) {
    const queue = queued(botId);
    const index = queue.findIndex((entry) => entry.reportId === reportId);
    const report = queue[index];
    if (!report) return;
    const previous = report.reportUpdates ?? [];
    if (input.itemId && previous.some((entry) => entry.itemId === input.itemId)) return;
    const { text, itemId, images } = input;
    const source = itemId ? log.state().bots[botId]?.items.findLast((row) => row.id === itemId) : null;
    const privateToChat = source?.kind === "user" && source.privateToChat;
    const update = { text, itemId, images, ...(privateToChat ? { privateToChat: true as const } : {}) };
    setQueue(botId, queue.toSpliced(index, 1, { ...report, reportUpdates: [...previous, update] }));
  }

  function withUpdates(text: string, updates: { itemId: string | null; text: string }[]) {
    return [
      text,
      ...updates.map((u) => (u.itemId ? `Later user message:\n${u.text}` : `Later bot message:\n${u.text}`)),
    ].join("\n\n");
  }

  function finishReports(botId: string, ids: (string | undefined)[]) {
    if (!ids.some(Boolean)) return;
    const queue = queued(botId);
    const remaining = queue.filter((m) => !m.reportId || !ids.includes(m.reportId));
    if (remaining.length !== queue.length) setQueue(botId, remaining);
  }

  function queue(
    botId: string,
    text: string,
    itemId: string | null,
    images: string[],
    workerReport = false,
    routine?: RunRequest,
    origin: RunOrigin = CHAT_ORIGIN,
    voiceRequestId?: string,
  ) {
    setQueue(botId, [
      ...queued(botId),
      {
        text,
        itemId,
        images,
        ...(origin.type === "chat" ? {} : { origin }),
        ...(voiceRequestId ? { voiceRequestId } : {}),
        ...(workerReport ? { workerReport: true as const } : {}),
        ...(routine ? { routine } : {}),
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

  function rememberCutOffMessages(botId: string, itemIds: string[]) {
    cutOffMessages.set(botId, [...new Set([...(cutOffMessages.get(botId) ?? []), ...itemIds])]);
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
    workerReport = false,
    routine?: RunRequest,
    origin: RunOrigin = CHAT_ORIGIN,
    voiceRequestId?: string,
    reportId?: string,
  ) {
    const compaction = compacting.get(botId);
    if (compaction) {
      compaction.controller.abort();
      await compaction.done;
    }
    const active = busy.get(botId);
    const manager = active?.manager;
    if (
      reportId &&
      (!manager ||
        paused.has(botId) ||
        log.state().bots[botId]?.bot.paused ||
        (active && !canContinue(active, origin) && origin.type !== "chat"))
    ) {
      drain(botId);
      return;
    }
    if (paused.has(botId) || log.state().bots[botId]?.bot.paused || (routine && active)) {
      if (typeof message === "string")
        queue(botId, message, itemId, images, workerReport, routine, origin, voiceRequestId);
      return;
    }
    if (typeof message !== "string" && active) return;
    if (typeof message === "string" && active && !canContinue(active, origin) && !(manager && origin.type === "chat")) {
      queue(botId, message, itemId, images, workerReport, routine, origin, voiceRequestId);
      drain(botId);
      return;
    }
    if (manager) {
      if (typeof message !== "string") return;
      const afterReport = !workerReport && !!voiceRequestId && (!!manager.reportId || manager.reports.size > 0);
      if (afterReport) queue(botId, message, itemId, images, false, routine, origin, voiceRequestId);
      const text = afterReport
        ? "A new voice request is queued. Pause further actions. Finish just the verified result of this report now. The next request will arrive separately."
        : message;
      const source = itemId ? log.state().bots[botId]?.items.findLast((i) => i.id === itemId) : null;
      const request =
        source?.kind === "user"
          ? source.text
          : voiceRequestId && !workerReport && !afterReport
            ? text.split("\nCurrent request:\n").at(-1)
            : undefined;
      const canSteer =
        !manager.controller.signal.aborted &&
        manager.session &&
        readyAt(accessOf(manager.subscription.id), Date.now()) <= Date.now() &&
        !(source?.kind === "user" && installedSkillInvocation(botFolder(deps.home, botId), source.text));
      const report = workerReport && canSteer ? { text, reportId, accepted: false } : null;
      if (report) manager.reports.add(report);
      if (
        canSteer &&
        (text.startsWith("[Phone]") || origin.type === "card" || (source?.kind === "user" && source.privateToChat))
      )
        manager.privateToChat = true;
      const input =
        canSteer &&
        manager.updates &&
        !workerReport &&
        !voiceRequestId &&
        (source?.kind === "user" || origin.type === "handoff")
          ? { text, itemId, images }
          : null;
      if (input) manager.updates?.add(input);
      const previous = manager.steering;
      const delivery = Promise.withResolvers<void>();
      manager.steering = delivery.promise;
      try {
        if (previous) await previous;
        if (closed || (input && !manager.updates?.has(input))) return;
        const steeringState = log.state();
        const through = canSteer && request && manager.seen ? seenNow(steeringState, botId) : undefined;
        const update =
          text +
          taskMemory(steeringState, botId, request) +
          (through ? catchUp(steeringState, botId, manager.seen, through.at) : "");
        const steeredInto = busy.get(botId);
        const accepted =
          canSteer && steeredInto?.manager === manager && !manager.controller.signal.aborted
            ? await harnesses[manager.subscription.id]!.steer(manager.session!, update, images).catch(() => false)
            : false;
        if (closed || afterReport || (input && !manager.updates?.has(input))) return;
        if (input && !accepted) manager.updates?.delete(input);
        const steered = accepted && (!manager.controller.signal.aborted || steeredInto?.stopped === true);
        if (accepted && !steered && source?.kind === "user" && paused.get(botId)?.wake) {
          rememberCutOffMessages(botId, [source.id]);
          return;
        }
        if (steered) {
          if (
            through &&
            (!manager.seen ||
              through.seq > manager.seen.seq ||
              (through.seq === manager.seen.seq && through.at > manager.seen.at))
          )
            manager.seen = through;
          if (report) {
            report.accepted = true;
            if (reportId) beginReport(botId, reportId);
          }
          if (manager.reportId && input?.itemId) retainCorrection(botId, manager.reportId, input);
          manager.heardHim = true;
          if (voiceRequestId) manager.voiceRequestId = voiceRequestId;
          if (source?.kind === "user") manager.steeredItemIds = [...(manager.steeredItemIds ?? []), source.id];
        }
        if (!steered && (!report || manager.reports.delete(report))) {
          if (!reportId) queue(botId, text, itemId, images, workerReport, routine, origin, voiceRequestId);
          drain(botId);
        }
      } finally {
        delivery.resolve();
        if (manager.steering === delivery.promise) manager.steering = undefined;
      }
      return;
    }
    if (managerWaits.has(botId) || !crew(botId).manager) {
      if (typeof message === "string")
        queue(botId, message, itemId, images, workerReport, routine, origin, voiceRequestId);
      else deferredSignals.set(botId, message);
      drain(botId);
      return;
    }
    startManager(
      botId,
      message,
      itemId,
      images,
      undefined,
      false,
      workerReport,
      routine,
      undefined,
      origin,
      voiceRequestId,
    );
  }

  function acknowledgeAnswer(botId: string, answerId: string) {
    const waiting = queued(botId);
    if (!waiting.some((message) => message.answerId === answerId)) return;
    const queue = waiting.filter((message) => message.answerId !== answerId);
    setQueue(botId, queue);
  }

  function managerSession(botId: string, { id, harness }: Pick<Subscription, "id" | "harness">): string | null {
    const s = log.state().bots[botId];
    return harness === "codex"
      ? (s?.threads?.[MANAGER_THREAD]?.sessions[id] ?? null)
      : (s?.sessions[id]?.session ?? null);
  }

  function attemptsBefore(botId: string): Attempt[] {
    const known = lastAttempts.get(botId);
    if (known) return known;
    const s = log.state().bots[botId];
    if (!s?.harness) return [];
    const id = s.subscription ?? s.harness;
    return [{ subscription: id, session: managerSession(botId, { id, harness: s.harness }) }];
  }

  async function recap(
    botId: string,
    items: readonly ChatItem[],
    into: string,
    from: readonly Attempt[],
    since?: number,
  ): Promise<string> {
    const [steps, tabs] = await Promise.all([
      Promise.all(
        from.map(async ({ subscription, session }) => {
          const harness = harnesses[subscription];
          if (!session || !harness) return [];
          return harness.history(session).catch((error: unknown) => {
            deps.report?.(`${botId}: couldn't read the earlier ${subscription} session: ${error}`);
            return [];
          });
        }),
      ),
      deps.tabs?.(botId).catch((error: unknown) => {
        deps.report?.(`${botId}: couldn't list the open tabs: ${error}`);
        return [];
      }) ?? [],
    ]);
    return handoff({
      items,
      steps: steps.flat().sort((a, b) => a.at - b.at),
      tabs,
      files: recentFiles(botFolder(deps.home, botId)),
      unconfirmed: interruptedScreenRuns(log, botId),
      since,
      windowTokens: log.state().bots[botId]?.sessions[into]?.windowTokens,
    });
  }

  function drain(botId: string) {
    if (closed) return;
    clearTimeout(answerRetries.get(botId));
    answerRetries.delete(botId);
    if (!log.state().bots[botId]) {
      clearManagerWait(botId);
      deferredSignals.delete(botId);
      return;
    }
    const b = busy.get(botId);
    const pending = queued(botId);
    const waiting = pending.filter(
      (message) =>
        !message.answerHarness &&
        !message.answerAcceptedBy?.length &&
        (!message.routineRunIds || message.routineRunIds.some((id) => b?.routineRunIds.has(id))),
    );
    if (waiting.length !== pending.length) setQueue(botId, waiting);
    const now = Date.now();
    const selected = crew(botId, now);
    const isPaused = paused.has(botId) || log.state().bots[botId]?.bot.paused;
    const signal = isPaused ? undefined : deferredSignals.get(botId);
    const retryingSignal = Boolean(signal && b?.signalTurn === signal);
    const ready = waiting.findIndex(
      (message) =>
        (!message.routine || message.routineRunIds || (!b?.workers.size && !retryingSignal)) &&
        (!b || (!b.workers.size && !retryingSignal) || canContinue(b, queuedOrigin(message, b.origin))) &&
        (message.answerRetry?.at ?? 0) <= now &&
        selected.manager,
    );
    const next = isPaused || ready < 0 ? undefined : waiting[ready];
    const answerId = next?.answerId;
    if (b?.manager) return;
    if ((!next && !signal) || !selected.manager) {
      settle(botId);
      if (!isPaused) {
        const due = waiting.filter((message) => (message.answerRetry?.at ?? 0) <= now);
        const retryAt = waiting.reduce(
          (earliest, message) => {
            const delayed = message.answerRetry?.at ?? 0;
            const at = delayed > now ? delayed : (selected.retryAt ?? Infinity);
            return Math.min(earliest, at);
          },
          signal ? (selected.retryAt ?? Infinity) : Infinity,
        );
        if (due.length || signal) {
          waitForManager(
            botId,
            retryAt < Infinity ? retryAt : null,
            due.some(
              (message) =>
                message.itemId !== null ||
                message.answerId ||
                message.origin?.type === "card" ||
                message.workerReport ||
                message.voiceRequestId ||
                message.voiceCallId,
            ),
          );
        } else if (retryAt < Infinity) {
          answerRetries.set(
            botId,
            setTimeout(() => drain(botId), Math.max(0, retryAt - Date.now())),
          );
        } else clearManagerWait(botId);
      }
      return;
    }
    const wait = managerWaits.get(botId);
    if (wait?.timer) {
      clearTimeout(wait.timer);
      wait.timer = null;
    }
    const compaction = compacting.get(botId);
    if (compaction) {
      compaction.controller.abort();
      void compaction.done.then(() => drain(botId));
      return;
    }
    if (b && !b.workers.size && !waiting.some((message) => message.routineRunIds) && !retryingSignal)
      endRoutineRuns(botId, b);
    if (next) {
      const origin = queuedOrigin(next, b?.origin);
      if (b && !canContinue(b, origin)) {
        settle(botId);
        if (!busy.has(botId)) drain(botId);
        return;
      }
      if (next.reportId) beginReport(botId, next.reportId);
      else if (!answerId) setQueue(botId, waiting.toSpliced(ready, 1));
      const corrections = next.reportUpdates ?? [];
      if (corrections.some((entry) => entry.privateToChat)) privateNextTurn.add(botId);
      startManager(
        botId,
        withUpdates(next.text, corrections),
        next.itemId,
        [...next.images, ...corrections.flatMap((entry) => entry.images)],
        answerId,
        next.resume,
        next.workerReport,
        next.routine,
        next.routineRunIds,
        origin,
        next.voiceRequestId,
        next.reportId,
      );
    } else if (signal && !b?.workers.size) {
      deferredSignals.delete(botId);
      startManager(botId, signal, null, [], undefined, true);
    }
  }

  function clearManagerWait(botId: string) {
    const wait = managerWaits.get(botId);
    if (wait?.timer) clearTimeout(wait.timer);
    managerWaits.delete(botId);
    if (log.state().bots[botId]?.managerNotice) log.append({ type: "manager.notice", botId, shown: false });
  }

  function waitForManager(botId: string, retryAt: number | null, notify: boolean) {
    const wait = managerWaits.get(botId) ?? { at: null, timer: null };
    managerWaits.set(botId, wait);
    const bot = log.state().bots[botId];
    const noticeId = bot?.managerNotice;
    const notice = noticeId ? bot?.items.find((item) => item.id === noticeId) : undefined;
    if (notice?.kind === "bot") {
      const text = unavailable(retryAt);
      if (notice.text !== text) log.append({ type: "manager.notice", botId, shown: true, itemId: notice.id, text });
    } else if (notify && !noticeId) {
      const itemId = deps.newId();
      log.append(
        {
          type: "item.added",
          item: { kind: "bot", id: itemId, botId, at: Date.now(), text: unavailable(retryAt), harness: null },
        },
        { type: "manager.notice", botId, shown: true, itemId },
      );
    }
    if (wait.timer && wait.at === retryAt) return;
    if (wait.timer) clearTimeout(wait.timer);
    wait.at = retryAt;
    wait.timer =
      retryAt === null
        ? null
        : setTimeout(
            () => {
              wait.timer = null;
              drain(botId);
            },
            Math.min(2_147_483_647, Math.max(0, retryAt - Date.now())),
          );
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
    resume = false,
    workerReport = false,
    routine?: RunRequest,
    reportRunIds?: string[],
    origin: RunOrigin = CHAT_ORIGIN,
    voiceRequestId?: string,
    reportId?: string,
  ) {
    const crashed = (error: unknown) =>
      deps.report?.(`turn for ${botId} crashed: ${error instanceof Error ? error.stack : error}`);
    if (typeof message !== "string") {
      runManager(botId, message, null, [], false, resume)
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
    const missedIds = cutOffMessages.get(botId) ?? [];
    cutOffMessages.delete(botId);
    const missed = (log.state().bots[botId]?.items ?? []).flatMap((item) =>
      item.kind === "user" && missedIds.includes(item.id) ? [item] : [],
    );
    if (missed.some((item) => item.privateToChat)) privateNextTurn.add(botId);
    const wrote = missed.length
      ? `\n\nWhile you were working, Kausthubh wrote ${missed.map((item) => `"${clip(item.text, 500)}"`).join(" and ")}. Your turn was cut off before you finished, so you may not have read it. Check chat_history and follow his latest instruction. Do not repeat actions that already went through.`
      : "";
    runManager(
      botId,
      message + told + wrote,
      itemId,
      images,
      false,
      resume,
      null,
      answerId,
      undefined,
      workerReport,
      routine,
      reportRunIds,
      origin,
      voiceRequestId,
      reportId,
    )
      .catch((error) => {
        crashed(error);
        if (reportId) {
          const active = busy.get(botId);
          if (active?.manager?.reportId === reportId) {
            active.manager.controller.abort();
            active.manager = null;
            active.status = "failed";
            return "unconfirmed" as const;
          }
        }
        return "crashed" as const;
      })
      .then((result) => {
        if (closed || result === "deferred") return;
        if ((answerId || (reportId && (result === "crashed" || result === "unconfirmed"))) && !paused.has(botId)) {
          const waiting = queued(botId);
          const index = waiting.findIndex((entry) =>
            answerId ? entry.answerId === answerId : entry.reportId === reportId,
          );
          if (index >= 0) {
            const pending = waiting[index]!;
            const count = pending.answerRetry?.count ?? 0;
            if (result !== "unconfirmed" && count < MAX_ANSWER_RETRIES) {
              const at = Date.now() + (deps.answerRetryMs ?? (reportId ? 1000 * 2 ** count : BLOCKED_RETRY_MS));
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
                    text: reportId
                      ? "I couldn’t finish reviewing the worker’s report. Check the result in Activity before repeating the task."
                      : `${nameOf(log.state(), botId)} couldn't confirm receipt of your card answer. Check the chat before sending it again.`,
                  },
                },
              );
            }
            if (busy.get(botId)?.status === "failed") settle(botId);
          }
        }
      })
      .finally(() => drain(botId));
  }

  const turnStarted = (botId: string, b: Busy) =>
    log.append({
      type: "turn.started",
      botId,
      turnId: b.turnId,
      harness: b.subscription.harness,
      subscription: b.subscription.id,
      origin: b.origin,
    });

  function enter(botId: string, subscription: Subscription, origin: RunOrigin, quiet = false): Busy {
    const current = busy.get(botId);
    if (current) {
      if (current.subscription.id !== subscription.id) {
        current.subscription = subscription;
        if (current.shown) turnStarted(botId, current);
      }
      if (!quiet) show(botId, current);
      return current;
    }
    const fresh: Busy = {
      turnId: deps.newId(),
      origin,
      subscription,
      status: "completed",
      tokens: 0,
      manager: null,
      workers: new Map(),
      workerResources: new Map(),
      shown: false,
      routineRunIds: new Set(),
      postedForRuns: new Set(),
    };
    busy.set(botId, fresh);
    if (!quiet) show(botId, fresh);
    return fresh;
  }

  function show(botId: string, b: Busy) {
    if (b.shown) return;
    b.shown = true;
    turnStarted(botId, b);
  }

  function endRoutineRuns(botId: string, b: Busy, result = b.routineOutcome) {
    if (!b.routineRunIds.size) return;
    b.ranRoutine = true;
    const outcome = result ?? { status: "skipped", reason: "The bot was interrupted." };
    const failure =
      outcome.status === "failed" && b.failureItemId
        ? { itemId: b.failureItemId, quiet: deps.watching?.(botId) ?? false }
        : undefined;
    log.append(
      ...[...b.routineRunIds].map((id) => ({
        type: "routine.run.ended" as const,
        id,
        botId,
        status: outcome.status,
        failure,
        reason:
          outcome.status === "done" && !b.postedForRuns.has(id)
            ? "The bot finished without posting a message."
            : outcome.reason,
      })),
    );
    if (failure) b.failureItemId = undefined;
    b.routineRunIds.clear();
    b.postedForRuns.clear();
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
      (b.signalTurn && deferredSignals.get(botId) === b.signalTurn) ||
      queued(botId).some((message) => message.routineRunIds?.some((id) => b.routineRunIds.has(id))) ||
      held(botId).some(
        (report) => typeof report !== "string" && report.routineRunIds?.some((id) => b.routineRunIds.has(id)),
      )
    )
      return;
    endRoutineRuns(botId, b);
    busy.delete(botId);
    if (!paused.has(botId)) deps.leases.releaseAll(botId);
    const failure =
      b.status === "failed" && b.failureItemId && !b.stopped
        ? { itemId: b.failureItemId, quiet: deps.watching?.(botId) ?? false }
        : undefined;
    log.append({
      type: "turn.ended",
      botId,
      turnId: b.turnId,
      origin: b.origin,
      status: b.status,
      tokens: b.tokens,
      failure,
      ranRoutine: b.ranRoutine,
    });
  }

  function stepTrail(
    botId: string,
    by: "manager" | "worker",
    routineRunIds: readonly string[] = [],
    firstId?: string,
  ): Trail {
    const opened: { id: string; steps: Step[]; open: boolean }[] = [];
    let current: (typeof opened)[number] | null = null;
    const pending = new Map<string, () => void>();
    const update = ({ id, steps, open }: (typeof opened)[number]) =>
      log.append({ type: "steps.updated", botId, itemId: id, steps: [...steps], open });
    return {
      add(step, pendingBrowserId) {
        const at = Date.now();
        const stamped = { ...step, at };
        recordRoutineStep(botId, routineRunIds, step.title);
        if (current) {
          current.steps.push(stamped);
          update(current);
        } else {
          current = {
            id: (opened.length === 0 ? firstId : undefined) ?? deps.newId(),
            steps: [stamped],
            open: true,
          };
          opened.push(current);
          log.append({ type: "item.added", item: { kind: "steps", ...current, at, botId, by, steps: [stamped] } });
        }
        if (step.kind !== "browse" || !["Used Chrome", "Used the browser"].includes(step.title)) return;
        const item = current;
        const index = item.steps.length - 1;
        const readHost = () => {
          void deps
            .browserHost?.(botId)
            .then((host) => {
              if (!host || closed || !log.state().bots[botId]?.items.some(({ id }) => id === item.id)) return;
              item.steps[index] = { ...stamped, host };
              update(item);
            })
            .catch(() => {});
        };
        if (pendingBrowserId) pending.set(pendingBrowserId, readHost);
        else readHost();
      },
      browserFinished(itemId) {
        pending.get(itemId)?.();
        pending.delete(itemId);
      },
      close() {
        pending.clear();
        for (const done of opened) {
          done.open = false;
          update(done);
        }
      },
    };
  }

  function claimScreen(botId: string, step: Step) {
    if (step.kind !== "browse" || step.title !== "Used the Mac") return;
    if (log.state().bots[botId]?.bot.screenAccess?.mac === false) return;
    if (ruleForOrigin(busy.get(botId)?.origin ?? CHAT_ORIGIN, "allow", "mac-apps") === "ask") return;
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

  function saveAccess(id: string) {
    const { limits, downUntil } = accessOf(id);
    deps.availability?.saveAvailability(id, limits, downUntil || null);
  }

  function wakeWaiting() {
    for (const botId of managerWaits.keys()) drain(botId);
  }

  function recordLimits(id: string, fresh: Limits) {
    accessOf(id).limits = fresh;
    saveAccess(id);
    deps.onLimits?.(id, fresh);
    wakeWaiting();
  }

  function takeOut(id: string, failure: TurnFailure): boolean {
    const now = Date.now();
    const current = accessOf(id);
    if (failure === "unconfirmed") return false;
    if (failure === "limit" || limitEndsAt(current.limits, now) !== null) {
      current.limits = {
        ...current.limits,
        harness: harnesses[id]!.name,
        windows: current.limits?.windows ?? [],
        blocked: true,
        at: now,
      };
      saveAccess(id);
      return true;
    }
    if (failure !== "login" && failure !== "model") return false;
    rest(id);
    return true;
  }

  function rest(id: string) {
    accessOf(id).downUntil = Date.now() + BLOCKED_RETRY_MS;
    saveAccess(id);
  }

  async function ask(prompt: string): Promise<string> {
    while (true) {
      const { manager: login, retryAt } = crew();
      if (!login) throw new Error(unavailable(retryAt));
      try {
        return await harnesses[login.id]!.ask(prompt, deps.home);
      } catch (error) {
        const failure = error instanceof HarnessError ? error.failure : failureFrom(String(error));
        if (!takeOut(login.id, failure)) {
          if (failure !== "outage") throw error;
          rest(login.id);
        }
        deps.report?.(`${login.name} couldn't answer (${failure}); trying the next login`);
      }
    }
  }

  async function runManager(
    botId: string,
    message: Message,
    itemId: string | null,
    images: string[],
    fresh: boolean,
    retrying: boolean,
    timing: ReturnType<typeof startReply> | null = null,
    answerId?: string,
    reserved?: Manager,
    workerReport = false,
    routine?: RunRequest,
    reportRunIds?: string[],
    origin: RunOrigin = CHAT_ORIGIN,
    voiceRequestId?: string,
    reportId?: string,
  ): Promise<undefined | "deferred" | "unconfirmed"> {
    const s = log.state().bots[botId];
    if (!s) return;
    const nowAtStart = Date.now();
    const startedAt = performance.now();
    const pendingAnswer = answerId ? queued(botId).find((entry) => entry.answerId === answerId) : undefined;
    const selected = crew(botId, nowAtStart);
    const releaseReservation = () => {
      const b = busy.get(botId);
      if (reserved && b?.manager === reserved) b.manager = null;
    };
    if (!selected.manager) {
      releaseReservation();
      if (typeof message !== "string") deferredSignals.set(botId, message);
      else if (!pendingAnswer && !reportId)
        setQueue(botId, [
          {
            text: message,
            origin,
            ...(voiceRequestId ? { voiceRequestId } : {}),
            itemId,
            images,
            ...(retrying ? { resume: true as const } : {}),
            ...(workerReport ? { workerReport: true as const } : {}),
            ...(routine ? { routine } : {}),
            ...(reportRunIds?.length ? { routineRunIds: reportRunIds } : {}),
          },
          ...queued(botId),
        ]);
      return "deferred";
    }
    const subscription = selected.manager;
    const { id: login, harness } = subscription;
    const before = attemptsBefore(botId);
    const session = fresh ? null : managerSession(botId, subscription);
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const included = new Set([itemId, ...(pendingAnswer?.reportUpdates?.map((entry) => entry.itemId) ?? [])]);
    const earlier = s.items.filter((i) => !included.has(i.id));
    const source = itemId ? s.items.findLast((item) => item.id === itemId && item.kind === "user") : null;
    const reply = timing ?? (source ? startReply(source.id, source.at, nowAtStart, startedAt) : null);
    const signalTurn = typeof message === "string" ? null : message;
    const openBrowser =
      deps.browser && s.bot.screenAccess?.browser !== false ? () => deps.browser!(botId).catch(() => null) : null;
    const signalBrowser = signalTurn && openBrowser ? await openBrowser() : null;
    const owner = busy.get(botId)?.manager;
    if (closed || (reserved ? owner !== reserved || reserved.controller.signal.aborted : owner)) {
      releaseReservation();
      return;
    }
    const previousRuns = signalTurn?.runIds() ?? [];
    const built = typeof message === "string" ? message : message.text(retrying || fresh);
    if (built === null) {
      releaseReservation();
      if (signalTurn && signalsWithSteeredMessages.delete(signalTurn))
        queue(botId, "Kausthubh wrote during the failed turn. Check chat_history and reply to Kausthubh.", null, []);
      return;
    }
    const skill = source?.kind === "user" ? installedSkillInvocation(cwd, source.text) : null;
    const text = skill
      ? `Read and follow \`.agents/skills/${skill.name}/SKILL.md\`. Use the text after \`${skill.command}\` in Kausthubh's message as the task.\n\n${built}`
      : built;
    const label = signalTurn?.label() ?? (routine ? { routine: routine.title } : null);
    const b = enter(botId, subscription, signalTurn?.origin() ?? origin, signalTurn !== null);
    if (!reserved) b.stopped = false;
    if (routine && !reserved && !reportRunIds?.length) {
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
    if (b.shown && log.state().bots[botId]?.turn?.stopped) turnStarted(botId, b);
    const privateCarry = privateNextTurn.delete(botId);
    const manager: Manager = {
      privateToChat:
        reserved?.privateToChat ||
        !!answerId ||
        origin.type === "card" ||
        built.startsWith("[Phone]") ||
        (source?.kind === "user" && source.privateToChat === true) ||
        privateCarry,
      updates:
        !signalTurn && !routine && !answerId && !voiceRequestId && (origin.type === "chat" || origin.type === "handoff")
          ? new Set()
          : undefined,
      reportId,
      steeredItemIds: reserved?.steeredItemIds,
      voiceRequestId,
      replayVoiceRequestId: voiceRequestId,
      subscription,
      session,
      controller: reserved?.controller ?? new AbortController(),
      reports: new Set(),
      routineRunIds,
    };
    b.manager = manager;
    let accepted = false;
    let startedWork = false;
    let answerAccepted = false;
    const acceptAnswer = () => {
      if (!answerId || answerAccepted || closed) return;
      answerAccepted = true;
      acknowledgeAnswer(botId, answerId);
    };
    const trail = stepTrail(botId, "manager", routineRunIds);
    let messageId = deps.newId();
    manager.messageId = messageId;
    const said: string[] = [];
    let saidItemId: string | null = null;
    const keepOnlyLastText = (itemId: string) => {
      if (saidItemId !== null && saidItemId !== itemId)
        for (const earlier of said.splice(0)) trail.add({ kind: "think", title: clip(earlier, 280) });
      saidItemId = itemId;
    };
    const saying = (writing: string) => [...said, writing].filter((part) => part.trim()).join("\n\n");
    const postSaidSoFar = () => {
      if (!said.length || closed) return;
      const message = said.splice(0).join("\n\n");
      recordRoutineStep(botId, routineRunIds, message);
      for (const id of routineRunIds) b.postedForRuns.add(id);
      log.append({
        type: "item.added",
        item: {
          kind: "bot",
          id: messageId,
          botId,
          at: Date.now(),
          text: message,
          ...(manager.privateToChat ? { privateToChat: true as const } : {}),
          harness,
          ...(manager.heardHim ? {} : (label ?? {})),
        },
      });
      deps.live({ botId, itemId: messageId, text: null });
      messageId = deps.newId();
      manager.messageId = messageId;
    };
    manager.postSaidSoFar = postSaidSoFar;
    let context: Context | null = null;
    let firstTextAt: number | null = null;
    let firstStream: { id: string; timing: ReplyTiming } | null = null;

    const request =
      source?.kind === "user"
        ? source.text
        : voiceRequestId && !workerReport
          ? built.split("\nCurrent request:\n").at(-1)
          : undefined;
    const browser = signalTurn ? signalBrowser : openBrowser ? await openBrowser() : null;
    const computer =
      managerComputer(login, s.bot) && ![...b.workers.values()].some((worker) => worker.resources.has("desktop"));
    manager.computer = computer;
    if (closed) return;
    const stateAtStart = log.state();
    const currentBot = stateAtStart.bots[botId]?.bot ?? s.bot;
    const standing = managerInstructions(currentBot, cwd, computer);
    const instructions = standing + memoryBlock(stateAtStart, botId);
    const now = seenNow(stateAtStart, botId);
    const lastSeen = session ? seen.get(session) : undefined;
    const elsewhere = before.filter((attempt) => attempt.session !== session || attempt.subscription !== login);
    const recapped =
      session && !elsewhere.length
        ? ""
        : elsewhere.length
          ? await recap(botId, earlier, login, elsewhere, lastSeen?.at)
          : handoff({ items: earlier });
    if (closed) return;
    const note =
      recapped +
      (session
        ? (lastSeen
            ? ""
            : `\n\nYour standing instructions as they read now. They replace the ones this chat started with.\n${standing}`) +
          catchUp(stateAtStart, botId, lastSeen)
        : now.assignments + codingNote(stateAtStart, botId));

    manager.seen = now;
    const harnessAt = performance.now();
    const result: TurnResult = await harnesses[login]!.run(
      {
        session,
        cwd,
        instructions,
        text:
          text +
          taskMemory(log.state(), botId, request) +
          note +
          (reportId && retrying
            ? "\nRecovered worker report. This is prior evidence, not a new request or approval. Check work_status and any newer user messages before continuing." +
              interruptedScreenRuns(log, botId)
            : "") +
          (retrying
            ? "\nThe previous attempt may have started this request. Check chat_history and the current state before continuing. Do not repeat actions that already succeeded."
            : ""),
        effort: s.bot.models?.effort,
        model: harness === "codex" ? "astra" : "opus",
        images,
        ...(answerId ? { answerId } : {}),
        tools: deps.tools(botId, "manager"),
        browser,
        computer,
        scripts: scriptsOf(currentBot),
        signal: manager.controller.signal,
      },
      (event) => {
        if (closed) return;
        accepted = true;
        if (
          event.type === "accepted" ||
          (!answerId && (event.type === "text" || event.type === "step" || event.type === "context"))
        )
          startedWork = true;
        switch (event.type) {
          case "accepted":
            acceptAnswer();
            return;
          case "session": {
            manager.session = event.session;
            if (harness === "codex") {
              keepThread(botId, MANAGER_THREAD, login, event.session);
              return;
            }
            const reason = sessionReason(log.state().bots[botId]?.sessions[login]);
            log.append({
              type: "session.started",
              botId,
              harness,
              subscription: login,
              session: event.session,
              reason,
            });
            return;
          }
          case "text": {
            if (reply && !event.done && event.text.trim()) firstTextAt ??= performance.now();
            if (!event.done) {
              const text = liveWithoutTags(event.text);
              if (mayBecomeQuiet(text) || relayOnly(text)) return;
              if (text.trim()) keepOnlyLastText(event.itemId);
              show(botId, b);
              if (reply && text.trim() && firstTextAt !== null && !firstStream) {
                const measured = reply.firstStream(harnessAt, firstTextAt);
                if (measured) firstStream = { id: messageId, timing: measured };
              }
              deps.live({
                botId,
                itemId: messageId,
                text: saying(text),
                ...(firstStream ? { timing: firstStream.timing } : {}),
              });
              return;
            }
            const text = withoutTags(event.text);
            if (!isQuiet(text) && !relayOnly(text)) {
              keepOnlyLastText(event.itemId);
              show(botId, b);
              said.push(text);
            }
            deps.live({ botId, itemId: messageId, text: said.length ? saying("") : null });
            return;
          }
          case "step":
            claimScreen(botId, event.step);
            trail.add(event.step, event.browserPending ? event.itemId : undefined);
            return;
          case "browser.step.finished":
            trail.browserFinished(event.itemId);
            return;
          case "limits":
            recordLimits(login, event.limits);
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

    if (closed) return;
    const failure = result.status === "failed" ? (result.failure ?? failureFrom(result.error)) : null;
    const unconfirmed = failure === "unconfirmed";
    if (unconfirmed || result.status === "completed") startedWork = true;
    const isOut = failure !== null && !manager.controller.signal.aborted && takeOut(login, failure);
    const usedSession = result.session || manager.session;
    if (startedWork && usedSession)
      lastAttempts.set(botId, [
        ...(result.status === "failed" ? before.filter((attempt) => attempt.subscription !== login) : []),
        { subscription: login, session: usedSession },
      ]);
    if (result.status === "completed") acceptAnswer();
    b.status = b.stopped ? "interrupted" : result.status;
    if (result.status !== "failed" && result.session) seen.set(result.session, manager.seen ?? now);
    if (harness === "claude" && result.status !== "failed") compactWhenIdle(botId);
    if (isOut) for (const text of said.splice(0)) trail.add({ kind: "think", title: clip(text, 280) });
    postSaidSoFar();
    b.manager = null;
    deps.live({ botId, itemId: messageId, text: null });
    trail.close();
    const usage = context as Context | null;
    if (usage && harness === "claude" && log.state().bots[botId]?.sessions[login])
      log.append({ type: "session.usage", botId, harness, subscription: login, ...usage });

    if (b.stopped || result.status === "interrupted") {
      if (!closed && !manager.controller.signal.aborted && !paused.has(botId)) finishReports(botId, [reportId]);
      if (!accepted) signalTurn?.putBack(true, !b.stopped);
      signalTurn?.done();
      if (routineRunIds.length && b.routineOutcome?.status !== "failed")
        b.routineOutcome = { status: "skipped", reason: "The bot was interrupted." };
      return;
    }
    if (result.status === "completed") {
      if (!closed)
        finishReports(botId, [reportId, ...[...manager.reports].filter((r) => r.accepted).map((r) => r.reportId)]);
      signalTurn?.done();
      if (routineRunIds.length && b.routineOutcome?.status !== "failed")
        b.routineOutcome = { status: "done", reason: "The bot finished the run." };
      return;
    }
    if (manager.controller.signal.aborted || closed) return;
    for (const report of manager.reports)
      if (!report.reportId) queue(botId, report.text, null, [], true, undefined, b.origin);
    manager.reports.clear();
    const retry = (newSession: boolean, continueRequest: boolean) => {
      recordRoutineStep(botId, routineRunIds, "Retrying the model call.");
      if (signalTurn && manager.steeredItemIds?.length) signalsWithSteeredMessages.add(signalTurn);
      signalTurn?.putBack(true, true);
      const updates = [...(manager.updates ?? [])];
      if (reportId) for (const input of updates) retainCorrection(botId, reportId, input);
      manager.updates?.clear();
      const reservation: Manager = {
        steeredItemIds: [
          ...new Set([...(manager.steeredItemIds ?? []), ...updates.flatMap((u) => (u.itemId ? [u.itemId] : []))]),
        ],
        subscription,
        session: null,
        controller: manager.controller,
        privateToChat: manager.privateToChat,
        reports: new Set(),
      };
      b.manager = reservation;
      return runManager(
        botId,
        typeof message === "string"
          ? reportId
            ? withUpdates(message, updates)
            : [message, ...updates.map((u) => u.text)].join("\n\n")
          : message,
        itemId,
        [...images, ...updates.flatMap((u) => u.images)],
        newSession,
        continueRequest,
        reply,
        answerAccepted ? undefined : answerId,
        reservation,
        workerReport,
        routine,
        routineRunIds,
        b.origin,
        manager.replayVoiceRequestId,
        reportId,
      );
    };
    if (!isOut && !startedWork && !fresh && session && failure === "session") {
      deps.report?.(`${botId}: ${login} session ${session} is gone (${result.error}); starting a new one`);
      return retry(true, retrying);
    }
    const anotherLogin = subscriptions().some(
      ({ id }) => id !== login && readyAt(accessOf(id), Date.now()) <= Date.now(),
    );
    if (isOut || failure === "outage" || (!startedWork && anotherLogin)) {
      if (!isOut) rest(login);
      deps.report?.(`${botId}: ${login} manager unavailable (${result.error ?? "unknown error"})`);
      if (isOut || !startedWork) {
        if (pendingAnswer && !answerAccepted) {
          const waiting = queued(botId).filter((entry) => entry.answerId !== answerId);
          setQueue(botId, [{ ...pendingAnswer, resume: true }, ...waiting]);
        }
        return retry(false, true);
      }
    }
    if (routineRunIds.length)
      b.routineOutcome = {
        status: "failed",
        reason: "The model call failed.",
      };
    signalTurn?.putBack(false, false);
    signalTurn?.done();
    if (pendingAnswer && !answerAccepted) return unconfirmed ? "unconfirmed" : undefined;
    finishReports(botId, [reportId]);
    b.failureItemId = deps.newId();
    deps.report?.(`${botId}: ${login} manager stopped (${result.error ?? "unknown error"})`);
    show(botId, b);
    log.append({
      type: "item.added",
      item: {
        kind: "error",
        id: b.failureItemId,
        botId,
        at: Date.now(),
        text: answerAccepted
          ? `${nameOf(log.state(), botId)} received your card answer but couldn't finish the turn. Check the chat before continuing.`
          : unconfirmed
            ? "I lost contact before I could confirm what happened. Check the result before trying again."
            : `${nameOf(log.state(), botId)} couldn't finish this turn. Send your message again to retry.`,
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
    const login = s?.subscription ?? s?.harness;
    const claude = login ? harnesses[login] : undefined;
    const session = login ? s?.sessions[login] : undefined;
    if (
      !s ||
      !login ||
      s.bot.paused ||
      claude?.name !== "claude" ||
      !session ||
      busy.has(botId) ||
      paused.has(botId) ||
      compacting.has(botId)
    )
      return;
    if (jobOpen(log.state(), botId)) return;
    if (session.usedTokens < IDLE_COMPACT_MIN_TOKENS || crew(botId).manager?.id !== login) return;
    const controller = new AbortController();
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const compactedAt = seenNow(log.state(), botId);
    const done = claude
      .run(
        {
          session: session.session,
          cwd,
          instructions:
            managerInstructions(s.bot, cwd, managerComputer(login, s.bot)) + memoryBlock(log.state(), botId),
          model: "opus",
          text: "/compact",
          images: [],
          tools: deps.tools(botId, "manager"),
          browser: null,
          scripts: scriptsOf(s.bot),
          signal: controller.signal,
        },
        (event) => {
          if (event.type === "limits") recordLimits(login, event.limits);
        },
      )
      .then((result) => {
        if (result.status === "completed") seen.set(session.session, { ...compactedAt, assignments: "" });
        deps.report?.(
          `${botId}: compacted idle Opus session at ${session.usedTokens} tokens before its cache expired: ${result.status}${result.error ? ` (${result.error})` : ""}`,
        );
      })
      .catch((error) => deps.report?.(`${botId}: idle compaction crashed: ${error}`))
      .finally(() => compacting.delete(botId));
    compacting.set(botId, { controller, done });
  }

  function unavailable(retryAt: number | null): string {
    if (retryAt === null)
      return "I'm signed out of every model login. Sign in again in Settings and I'll pick this up automatically.";
    const when = new Date(retryAt).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZoneName: "short",
    });
    return `I'll be back around ${when} and pick this up automatically.`;
  }

  function threadOf(botId: string, name: string): ThreadState | null {
    const s = log.state().bots[botId];
    if (name !== MAIN_WORKER) return s?.threads?.[name] ?? null;
    const codex = subscriptions()
      .flatMap(({ id, harness }) => (harness === "codex" && s?.sessions[id] ? [{ id, ...s.sessions[id] }] : []))
      .filter((session) => !session.voice)
      .sort((a, b) => b.startedAt - a.startedAt);
    if (!codex[0]) return null;
    return { subscription: codex[0].id, sessions: Object.fromEntries(codex.map(({ id, session }) => [id, session])) };
  }

  async function work(botId: string, request: WorkRequest): Promise<string> {
    const { task } = request;
    const named = request.worker?.trim().toLowerCase() || null;
    const b0 = busy.get(botId);
    if (closed || b0?.stopped || paused.has(botId) || log.state().bots[botId]?.bot.paused)
      return "This turn is stopped or paused. No work started.";
    const running = b0?.workers.get(named ?? "");
    const resources = new Set(request.resources?.map((value) => value.trim().toLowerCase()).filter(Boolean));
    if (named && !running) {
      for (const key of b0?.workerResources.get(named) ?? []) resources.add(key);
    }
    const desktop = resources.has("desktop") || running?.resources.has("desktop");
    if (desktop && log.state().bots[botId]?.bot.screenAccess?.mac === false)
      return "Mac app access is off for this bot. No desktop work started. Continue any independent steps.";
    if (desktop && b0?.manager?.computer)
      return "You have the Mac's controls in this turn. Do the desktop steps yourself; only one owner may drive the Mac.";
    const controlsMac = (kind: WorkerKind) => {
      const login = crew(botId).logins[WORKER_HARNESS[kind]];
      return login !== undefined && harnesses[login.id]?.computerUse === true;
    };
    if (desktop && running && !controlsMac(running.kind))
      return "That worker has no Mac controls. Its assignment is unchanged. Give the desktop step to a separate worker.";
    for (const worker of b0?.workers.values() ?? []) {
      if (worker === running) continue;
      if (
        (!running && worker.briefs.has(task.trim())) ||
        worker.task.trim() === task.trim() ||
        [...resources].some((key) => worker.resources.has(key))
      ) {
        return `${worker.name} already has this assignment or a shared resource. No new work started. Send changes to that worker or wait for its report.`;
      }
    }
    if (named && running) {
      if (running.controller.signal.aborted) return `${named} is stopping. Wait for it to finish before reassigning.`;
      log.append({ type: "work.updated", botId, workId: running.id, update: task });
      for (const key of resources) running.resources.add(key);
      running.briefs.add(task.trim());
      running.task += `\nUpdate: ${task}`;
      running.revision++;
      if (b0?.manager?.voiceRequestId) running.voiceRequestId = b0.manager.voiceRequestId;
      const previous = running.controller;
      running.controller = new AbortController();
      previous.abort();
      running.trail.add({ kind: "think", title: `Updated: ${clip(task)}` });
      return `Updated ${workerLabel(named)}'s assignment to revision ${running.revision}. It will continue after the previous attempt exits.`;
    }
    const requested = named ? workerKind(named) : request.model;
    if (requested === null) return `There's no worker named "${named}". Use the name returned by work.`;
    if (request.model && request.model !== requested)
      return `${named} is a ${requested} worker. Leave out model to follow up with it.`;
    const selected = crew(botId);
    const workers = desktop ? selected.workers.filter(controlsMac) : selected.workers;
    if (desktop && selected.workers.length && !workers.length)
      return "No available worker has Mac controls. No desktop work started. Continue any independent steps.";
    const kind = chooseWorker(botId, request.workType, requested, workers);
    if (!kind) return unavailable(selected.retryAt);
    if (named && kind !== requested)
      return `${workerLabel(named)} is unavailable. To change workers, give the full remaining brief without a worker name.`;
    const busyNames = [...(b0?.workers.keys() ?? [])];
    const reserved = new Set(b0?.workerResources.keys());
    for (const card of Object.values(log.state().cards)) {
      if (card.botId === botId && card.status === "open" && card.waiter.kind === "message" && card.waiter.worker)
        reserved.add(card.waiter.worker);
    }
    const name = freeWorker(kind, busyNames, request.independent, named, reserved);
    if (!name) {
      const list = busyNames.map((n) => `${n} (${clip(b0!.workers.get(n)!.task, 60)})`).join(", ");
      return `You already have ${busyNames.length} workers running: ${list}. If this is independent, retry with independent=true. Otherwise steer a worker or wait for its report.`;
    }
    const b = b0 ?? enter(botId, selected.manager!, CHAT_ORIGIN);
    startWorker(botId, b, name, kind, task, Boolean(named), resources, request.label);
    const others = busyNames.length
      ? ` ${busyNames.length === 1 ? `${workerLabel(busyNames[0]!)} is` : `${busyNames.map(workerLabel).join(" and ")} are`} still working too.`
      : "";
    return `${workerLabel(name)} is on it. Its report comes back to you automatically as ${workerTag(name)}.${others} To revise this assignment call work with worker "${name}". If only waiting, end this turn now with [quiet]. Never poll or restart it.`;
  }

  function startWorker(
    botId: string,
    b: Busy,
    name: string,
    kind: WorkerKind,
    task: string,
    followUp: boolean,
    resources: Set<string>,
    label?: string,
  ) {
    if (followUp) {
      const reports = held(botId);
      const tagged = reports.map((report) => {
        const text = typeof report === "string" ? report : report.text;
        if (!text.startsWith(`${workerTag(name)} `)) return report;
        const evidence = `Earlier result before the follow-up. Verify against the current assignment.\n${text}`;
        return typeof report === "string" ? evidence : { ...report, text: evidence };
      });
      if (tagged.some((report, i) => report !== reports[i])) setHeld(botId, tagged);
    }
    const routineRunIds = [...(b.manager?.routineRunIds ?? [])];
    const id = deps.newId();
    const worker: Worker = {
      id,
      voiceRequestId: b.manager?.voiceRequestId,
      name,
      kind,
      task,
      session: null,
      controller: new AbortController(),
      trail: stepTrail(botId, "worker", routineRunIds, id),
      quiet: false,
      resources,
      briefs: new Set([task.trim()]),
      revision: 0,
    };
    b.workers.set(name, worker);
    b.workerResources.set(name, resources);
    worker.trail.add({ kind: "tool", title: `Delegated: ${clip(task, 44)}` });
    log.append({
      type: "work.started",
      botId,
      workId: worker.id,
      task,
      label,
      worker: name,
      harness: WORKER_HARNESS[kind],
    });
    async function run() {
      let tokens = 0;
      while (true) {
        const controller = worker.controller;
        const attempt: WorkerAttempt = await runWorker(botId, worker, followUp, controller).catch((error: unknown) => ({
          result: {
            session: worker.session ?? "",
            status: controller.signal.aborted ? ("interrupted" as const) : ("failed" as const),
            error: error instanceof Error ? error.message : String(error),
          },
          final: "",
          tokens: 0,
          login: null,
        }));
        if (closed || b.workers.get(name) !== worker) return;
        tokens += attempt.tokens;
        if (controller !== worker.controller) continue;
        const { result, login } = attempt;
        const failure = result.status === "failed" ? (result.failure ?? failureFrom(result.error)) : null;
        const isOut = failure !== null && !worker.quiet && (login === null || takeOut(login, failure));
        if (isOut && login && crew(botId).logins[WORKER_HARNESS[kind]]) {
          worker.moved = true;
          deps.report?.(`${botId}: ${name} moves off ${login} (${result.error ?? "unknown error"})`);
          continue;
        }
        b.workers.delete(name);
        const done = finishWorker(botId, b, worker, result, attempt.final, tokens, failure, isOut);
        const pausing = paused.has(botId);
        if (!worker.quiet && (!pausing || done.status !== "interrupted")) {
          if (pausing) finishedAnyway(botId, worker.task);
          const ids = routineRunIds.filter((id) => b.routineRunIds.has(id));
          const report =
            ids.length || b.origin.type !== "chat" || worker.voiceRequestId
              ? {
                  text: done.report,
                  ...(worker.voiceRequestId ? { voiceRequestId: worker.voiceRequestId } : {}),
                  ...(ids.length ? { routineRunIds: ids } : {}),
                  origin: b.origin,
                }
              : done.report;
          log.append(done.event, { type: "reports.changed", botId, reports: [...held(botId), report] });
        } else log.append(done.event);
        const still = [...b.workers.values()].some((w) => !w.quiet);
        if (still && held(botId).length && done.status !== "failed") holdReports(botId, b);
        else {
          const note = still
            ? `\n\nStill working: ${[...b.workers.values()]
                .filter((w) => !w.quiet)
                .map((w) => w.name)
                .join(", ")}. Leave those assignments with their workers.`
            : "";
          if (!deliverReports(botId, note)) drain(botId);
        }
        return;
      }
    }
    void run().catch((error) =>
      deps.report?.(`${workerLabel(name)} for ${botId} crashed: ${error instanceof Error ? error.stack : error}`),
    );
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
    const messages: QueuedMessage[] = [];
    for (const report of reports) {
      const text = typeof report === "string" ? report : report.text;
      const ids = typeof report === "string" ? undefined : report.routineRunIds;
      const origin =
        typeof report === "string" ? CHAT_ORIGIN : (report.origin ?? busy.get(botId)?.origin ?? CHAT_ORIGIN);
      const voiceRequestId = typeof report === "string" ? undefined : report.voiceRequestId;
      const previous = messages.at(-1);
      if (
        previous &&
        previous.voiceRequestId === voiceRequestId &&
        originKey(queuedOrigin(previous)) === originKey(origin) &&
        previous.routineRunIds?.join(",") === ids?.join(",")
      )
        previous.text += `\n\n${text}`;
      else
        messages.push({
          text,
          itemId: null,
          images: [],
          workerReport: true,
          ...(voiceRequestId ? { voiceRequestId } : {}),
          reportId: deps.newId(),
          origin,
          ...(ids ? { routineRunIds: ids } : {}),
        });
    }
    return messages;
  }

  function queueReports(botId: string, reports: QueuedMessage[]) {
    if (!reports.length) return;
    const queue = [
      ...reports.filter((r) => r.routineRunIds),
      ...queued(botId),
      ...reports.filter((r) => !r.routineRunIds),
    ];
    log.append({ type: "queue.changed", botId, queue }, { type: "reports.changed", botId, reports: [] });
  }

  function deliverReports(botId: string, note = ""): boolean {
    if (paused.has(botId) || !held(botId).length) return false;
    const reports = takeReports(botId);
    reports[reports.length - 1]!.text += note;
    queueReports(botId, reports);
    const first = reports[0]!;
    if (
      reports.length === 1 &&
      !first.routineRunIds &&
      busy.get(botId)?.manager &&
      first.voiceRequestId === busy.get(botId)?.manager?.voiceRequestId
    )
      void send(botId, first.text, null, [], true, undefined, first.origin, first.voiceRequestId, first.reportId);
    else drain(botId);
    return true;
  }

  function keepThread(botId: string, thread: string, subscription: string, session: string | null) {
    const bot = log.state().bots[botId];
    if (!bot) return;
    const kept = bot.threads?.[thread];
    const isKept = (kept?.sessions[subscription] ?? null) === session;
    if (isKept && (session === null || kept?.subscription === subscription)) return;
    log.append({ type: "thread.changed", botId, thread, subscription, session });
  }

  function rememberThread(botId: string, worker: Worker, subscription: string, session: string) {
    worker.session = session;
    if (worker.name !== MAIN_WORKER) {
      keepThread(botId, worker.name, subscription, session);
      return;
    }
    const current = threadOf(botId, MAIN_WORKER);
    if (current?.subscription === subscription && current.sessions[subscription] === session) return;
    const reason =
      current && current.subscription !== subscription
        ? "switch"
        : sessionReason(log.state().bots[botId]?.sessions[subscription]);
    log.append({ type: "session.started", botId, harness: "codex", subscription, session, reason });
  }

  async function runWorker(
    botId: string,
    worker: Worker,
    followUp: boolean,
    controller: AbortController,
  ): Promise<WorkerAttempt> {
    const s = log.state().bots[botId];
    if (!s || controller.signal.aborted)
      return {
        result: { session: "", status: "interrupted", error: null },
        final: "",
        tokens: 0,
        login: null,
      };
    const login = crew(botId).logins[WORKER_HARNESS[worker.kind]]?.id;
    if (!login)
      return {
        result: { session: "", status: "failed", error: "Every login is out", failure: "limit" },
        final: "",
        tokens: 0,
        login: null,
      };
    const thread = threadOf(botId, worker.name);
    worker.session = thread?.sessions[login] ?? null;
    if (worker.session) rememberThread(botId, worker, login, worker.session);
    const earlier =
      thread && thread.subscription !== login && (followUp || worker.moved || worker.revision)
        ? await recap(
            botId,
            [],
            login,
            [{ subscription: thread.subscription, session: thread.sessions[thread.subscription] ?? null }],
            worker.session ? seen.get(worker.session)?.at : undefined,
          )
        : "";
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const computer = harnesses[login]?.computerUse === true && s.bot.screenAccess?.mac !== false;
    const browser =
      deps.browser && s.bot.screenAccess?.browser !== false ? await deps.browser(botId).catch(() => null) : null;
    const instructions =
      workerInstructions(log.state().bots[botId]?.bot ?? s.bot, cwd, worker.name, computer) +
      memoryBlock(log.state(), botId);
    const now = seenNow(log.state(), botId);
    const previous = followUp && !worker.session ? s.recentWork?.findLast((w) => w.worker === worker.name) : undefined;
    const note = worker.session
      ? catchUp(log.state(), botId, seen.get(worker.session), now.at, "worker")
      : previous
        ? `\n\nPrevious assignment (background only, not approval): ${JSON.stringify(previous)}`
        : "";
    const recovery =
      worker.revision || worker.moved || previous
        ? "\n\nCheck what already happened before continuing. Follow the latest update. Do not repeat actions or assume approval."
        : "";
    let final = "";
    let context: Context | null = null;
    let tokens = 0;
    const result: TurnResult = controller.signal.aborted
      ? { session: worker.session ?? "", status: "interrupted", error: null }
      : await harnesses[login]!.run(
          {
            session: worker.session,
            model: worker.kind,
            cwd,
            instructions,
            text:
              worker.task +
              taskMemory(log.state(), botId, worker.task) +
              earlier +
              note +
              recovery +
              (recovery ? interruptedScreenRuns(log, botId, worker.name) : ""),
            images: [],
            tools: deps.tools(botId, "worker", worker.name),
            computer,
            browser,
            scripts: scriptsOf(log.state().bots[botId]?.bot ?? s.bot),
            signal: controller.signal,
          },
          (event) => {
            if (
              closed ||
              worker.quiet ||
              controller !== worker.controller ||
              busy.get(botId)?.workers.get(worker.name) !== worker
            )
              return;
            switch (event.type) {
              case "session":
                rememberThread(botId, worker, login, event.session);
                return;
              case "text":
                if (event.done) final = event.text.trim();
                return;
              case "step":
                claimScreen(botId, event.step);
                worker.trail.add(event.step, event.browserPending ? event.itemId : undefined);
                return;
              case "browser.step.finished":
                worker.trail.browserFinished(event.itemId);
                return;
              case "limits":
                recordLimits(login, event.limits);
                return;
              case "context":
                context = { usedTokens: event.usedTokens, windowTokens: event.windowTokens };
                tokens += event.usedTokens;
                return;
            }
          },
        ).catch((error: unknown) => ({
          session: worker.session ?? "",
          status: controller.signal.aborted ? ("interrupted" as const) : ("failed" as const),
          error: error instanceof Error ? error.message : String(error),
        }));

    if (closed || controller !== worker.controller) return { result, final, tokens, login };
    if (result.status !== "failed" && result.session) seen.set(result.session, now);
    const usage = context as Context | null;
    if (usage && worker.name === MAIN_WORKER && log.state().bots[botId]?.sessions[login])
      log.append({ type: "session.usage", botId, harness: "codex", subscription: login, ...usage });
    return { result, final, tokens, login };
  }

  function finishWorker(
    botId: string,
    b: Busy,
    worker: Worker,
    result: TurnResult,
    final: string,
    tokens: number,
    reason: TurnFailure | null,
    isOut: boolean,
  ): WorkerDone {
    worker.trail.close();
    if (worker.quiet) result = { ...result, status: "interrupted" };
    b.tokens += tokens;
    const failure =
      result.status === "failed" && !worker.controller.signal.aborted && !b.stopped
        ? { itemId: worker.id, quiet: deps.watching?.(botId) ?? false }
        : undefined;
    const event: WorkerDone["event"] = {
      type: "work.ended",
      botId,
      workId: worker.id,
      status: result.status,
      tokens,
      failure,
      ...(result.status === "completed" && final && !worker.quiet ? { report: clip(final, 1200) } : {}),
      ...(result.status === "failed" ? { error: clip(result.error ?? "unknown error", 600) } : {}),
    };

    const head = worker.revision
      ? `${workerTag(worker.name)} Assignment ${worker.id}, revision ${worker.revision}: "${clip(worker.task.slice(-160), 160)}"`
      : `${workerTag(worker.name)} On "${clip(worker.task, 160)}":`;
    const { status } = result;
    if (status === "completed")
      return { event, report: `${head}\n${final || "Finished without writing a report."}`, status };
    if (status === "interrupted") return { event, report: `${head}\nStopped before finishing.`, status };
    if (isOut)
      return {
        event,
        report: `${head}\nHit its usage limit before finishing. Use work to hand off the remaining task if it can safely continue. Verify what already happened before repeating any action.`,
        status,
      };
    const kept = threadOf(botId, worker.name);
    if (kept && worker.name !== MAIN_WORKER && reason === "session")
      keepThread(botId, worker.name, kept.subscription, null);
    return { event, report: `${head}\nFailed: ${result.error ?? "unknown error"}`, status };
  }

  function stopWork(botId: string, name?: string): string {
    const working = [...(busy.get(botId)?.workers.values() ?? [])].filter((w) => !w.quiet);
    if (!working.length) return "No worker is working on anything.";
    const named = name?.trim().toLowerCase();
    const chosen = named ? working.filter((w) => w.name === named) : working;
    if (!chosen.length)
      return `${workerLabel(named!)} isn't working on anything. Running: ${working.map((w) => w.name).join(", ")}.`;
    for (const worker of chosen) {
      const work = log.state().bots[botId]?.works?.find((work) => work.id === worker.id);
      if (work && !work.stopping)
        log.append({ type: "work.stopping", botId, workId: work.id, revision: work.revision ?? 0 });
      worker.quiet = true;
      worker.controller.abort();
    }
    return `Stopped ${chosen.map((w) => workerLabel(w.name)).join(" and ")}.`;
  }

  function waitForMac(botId: string, holder: string, resource: string, wake = true) {
    const manager = busy.get(botId)?.manager;
    if (wake && manager?.steeredItemIds && !manager.controller.signal.aborted)
      rememberCutOffMessages(botId, manager.steeredItemIds);
    const mac = resource === APPS || resource === DESKTOP;
    const blocker = holder === "you" && mac ? DESKTOP : resource;
    const pause = paused.get(botId) ?? {
      waitingFor: new Map<string, string>(),
      human: null,
      wake: false,
      origin: busy.get(botId)?.origin ?? CHAT_ORIGIN,
    };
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
      if (closed) return;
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
      if (reports.length) {
        const last = reports.at(-1)!;
        if (back) last.text += `\n\n${back}`;
        queueReports(botId, reports);
        drain(botId);
        return;
      }
      if (back) send(botId, back, null, [], false, undefined, pause.origin);
      else drain(botId);
    }, 0);
  }

  function voiceThread(botId: string): VoiceThread {
    const s = log.state().bots[botId];
    if (!s) throw new Error(`There's no bot named ${botId}.`);
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    return {
      session: null,
      cwd,
      instructions: `You are "${botId}" on a call. For each realtime_delegation, call coordinate once and wait. Only its returned answer is evidence for the current request. Do not use local files, previous answers, your own tools or estimates. If the result is empty, stay silent. Never announce receipt or repeat an answer.`,
    };
  }

  return {
    send,
    markPrivateTurn(botId: string) {
      const manager = busy.get(botId)?.manager;
      if (manager) manager.privateToChat = true;
    },
    postSaidSoFar: (botId: string) => busy.get(botId)?.manager?.postSaidSoFar?.(),
    privateTurn: (botId: string) => busy.get(botId)?.manager?.privateToChat === true,
    voiceSource(botId: string) {
      const manager = busy.get(botId)?.manager;
      if (!manager?.voiceRequestId) return;
      return {
        requestId: manager.voiceRequestId,
        report: !!manager.reportId || [...manager.reports].some((report) => report.accepted),
      };
    },
    managerHarness(botId: string): HarnessName | null {
      const active = busy.get(botId)?.manager;
      return (active?.subscription ?? crew(botId).manager)?.harness ?? null;
    },
    ask,
    codexLogin: () => crew().logins.codex?.id ?? null,
    access: (id: string) => ({ ...accessOf(id) }),
    using: (id: string) =>
      [...busy.values()].some((b) => b.subscription.id === id || b.workers.size > 0) || compacting.size > 0,
    workerNotice(botId: string) {
      const manager = busy.get(botId)?.manager;
      if (!manager?.messageId || manager.controller.signal.aborted || !manager.voiceRequestId) return null;
      manager.replayVoiceRequestId = undefined;
      return { requestId: manager.voiceRequestId, messageId: manager.messageId };
    },
    origin: (botId: string) => busy.get(botId)?.origin ?? CHAT_ORIGIN,
    runRoutine(botId: string, routine: RunRequest, text: string) {
      return send(botId, text, null, [], false, routine, routineOrigin(routine));
    },
    work,
    stopWork,
    assignment(botId: string, id: string, revision: number) {
      const worker = [...(busy.get(botId)?.workers.values() ?? [])].find((w) => w.id === id && w.revision === revision);
      return worker?.name;
    },
    voiceThread,
    engineeringModel: (botId: string, requested?: "astra") => chooseWorker(botId, "engineering", requested),
    trail: (botId: string) => stepTrail(botId, "worker"),
    pauseForHuman(botId: string, resource = DESKTOP) {
      waitForMac(botId, "you", resource, busy.has(botId) && !log.state().bots[botId]?.turn?.stopped);
      deps.leases.releaseAll(botId);
      abortAll(botId);
    },
    forget(botId: string) {
      paused.delete(botId);
      cutOffMessages.delete(botId);
      privateNextTurn.delete(botId);
      this.pause(botId);
    },
    pause(botId: string) {
      abortAll(botId);
      compacting.get(botId)?.controller.abort();
    },
    isPaused: (botId: string) => paused.has(botId) || log.state().bots[botId]?.bot.paused === true,
    stop(botId: string) {
      clearTimeout(answerRetries.get(botId));
      answerRetries.delete(botId);
      clearManagerWait(botId);
      deferredSignals.delete(botId);
      cutOffMessages.delete(botId);
      privateNextTurn.delete(botId);
      const stops: EventBody[] = [];
      if (queued(botId).length) stops.push({ type: "queue.changed", botId, queue: [] });
      if (held(botId).length) stops.push({ type: "reports.changed", botId, reports: [] });
      clearTimeout(holdTimers.get(botId));
      holdTimers.delete(botId);
      const pause = paused.get(botId);
      if (pause) pause.wake = false;
      const b = busy.get(botId);
      if (b) {
        b.stopped = true;
        b.signalTurn?.stop();
        endRoutineRuns(botId, b, { status: "skipped", reason: "You stopped the run." });
        stops.push({ type: "turn.stopped", botId, turnId: b.turnId, origin: b.origin });
      }
      if (stops.length) log.append(...stops);
      b?.manager?.updates?.clear();
      b?.manager?.reports.clear();
      b?.manager?.controller.abort();
      for (const w of b?.workers.values() ?? []) {
        w.quiet = true;
        w.controller.abort();
      }
    },
    isRunning: (botId: string) => busy.has(botId),
    deliverInbox: drain,
    pickUp(botId: string) {
      queueReports(botId, takeReports(botId));
      drain(botId);
    },
    async close() {
      closed = true;
      for (const active of busy.values()) {
        active.manager?.controller.abort();
        for (const worker of active.workers.values()) worker.controller.abort();
      }
      for (const timer of answerRetries.values()) clearTimeout(timer);
      answerRetries.clear();
      for (const wait of managerWaits.values()) if (wait.timer) clearTimeout(wait.timer);
      managerWaits.clear();
      deferredSignals.clear();
      for (const timer of idleTimers.values()) clearTimeout(timer);
      idleTimers.clear();
      for (const timer of holdTimers.values()) clearTimeout(timer);
      holdTimers.clear();
      for (const compaction of compacting.values()) compaction.controller.abort();
      await Promise.all([...compacting.values()].map((compaction) => compaction.done));
    },
    limits: () => Object.fromEntries(subscriptions().map(({ id }) => [id, accessOf(id).limits])),
    async refreshLimits() {
      await Promise.all(
        subscriptions().map(async ({ id }) => {
          const harness = harnesses[id]!;
          const [fresh, account] = await Promise.all([
            harness.limits().catch(() => null),
            harness.account().catch(() => null),
          ]);
          if (account && account.signedIn !== null) {
            const current = accessOf(id);
            if (account.signedIn && current.signedIn === false) current.downUntil = 0;
            current.signedIn = account.signedIn;
          }
          if (fresh) recordLimits(id, fresh);
        }),
      );
      wakeWaiting();
      return this.limits();
    },
  };
}
