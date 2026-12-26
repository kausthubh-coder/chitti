import { homedir } from "node:os";
import { nameOf } from "@chitti/core/bots.logic";
import { andList } from "@chitti/core/chat.logic";
import { routineOf, routineThread, startedByHim } from "@chitti/core/origin.logic";
import {
  type Bot,
  CHAT_ORIGIN,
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
import { askersOf } from "@chitti/core/questions.logic";
import { screenAccessOf, scriptGrantOf } from "@chitti/core/screenAccess.logic";
import { isQuiet, mayBecomeQuiet } from "@chitti/core/signals.logic";
import { subscriptionsOf } from "@chitti/core/subscriptions.logic";
import { CALL_OVER, callEffort, liveCall, relayOnly } from "../calls/calls.logic.ts";
import { finishedPart, liveWithoutTags, withoutTags } from "../chat/chat.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import {
  answerInput,
  type Harness,
  type Limits,
  type ToolServer,
  type TurnFailure,
  type TurnResult,
} from "../harness/harness.ts";
import type { Leases } from "../leases/leases.ts";
import { memoryText } from "../memory/botMemory.logic.ts";
import { LONG_CALL_MS, type SafePoint, type Session } from "../restart/safePoint.ts";
import type { StoppedTurn } from "../restart/stoppedWork.ts";
import { type RunOutcome, type RunRequest, routineRunSummary } from "../routines/history.ts";
import { clip, fullTime } from "../text.logic.ts";
import type { ToolRole } from "../tools/gateway.ts";
import type { Ledger } from "../usage/ledger.ts";
import { startReply } from "../usage/timings.logic.ts";
import {
  type Access,
  BLOCKED_RETRY_MS,
  blockedAt,
  type Crew,
  failureFrom,
  limitEndsAt,
  readyAt,
  selectCoder,
  selectCrew,
  selectHelper,
} from "./crew.logic.ts";
import { botFolder, ensureBotFolder, installedSkillInvocation, recentFiles } from "./folders.ts";
import { jobText, managerInstructions, workerInstructions } from "./instructions.logic.ts";
import { listNote, listStanding } from "./jobList.ts";
import { openWork, routineBriefing, SUMMARY_RULES, sessionRecord, type Tab } from "./record.logic.ts";
import { checkedScriptGrant } from "./scriptAccess.ts";
import {
  changedInstructions,
  elsewhereSince,
  fingerprint,
  IDLE_COMPACT_MS,
  jobOpen,
  leftOpen,
  nearlyFull,
  othersWorking,
  type Sessions,
  sessionReason,
  sessionsInMemory,
  staleCards,
} from "./session.logic.ts";
import { SILENT_MS, type SilenceClock, watchSilence } from "./silence.ts";
import {
  freeWorker,
  MAIN_WORKER,
  MANAGER_THREAD,
  pagesIn,
  WORKER_HARNESS,
  type WorkerKind,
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
  onLimits?: (subscription: string, limits: Limits) => void;
  availability?: Pick<Ledger, "availability" | "saveAvailability">;
  sessions?: Sessions;
  compactAfterMs?: number;
  holdReportsMs?: number;
  onCall?: (botId: string) => boolean;
  answerRetryMs?: number;
  silenceClock?: SilenceClock;
  safePoint?: SafePoint;
};

export const HOLD_REPORTS_MS = 2 * 60_000;
const MAX_ANSWER_RETRIES = 2;
const MAX_OUTAGE_RETRIES = 12;
const LAST_WORDS_MS = 1500;
const STOP_LIMIT_MS = 4000;

const STEPS_ASIDE =
  "He wrote to you in the chat, so you answer that first. This call didn't go through. You come back to this job right after, in this same conversation.";

const TASK_CHANGED =
  "The manager just updated your task. This call didn't go through. The updated task comes next, in this same conversation.";

const WENT_SILENT =
  "Chitti stopped this attempt because the model sent nothing for a long time. This call didn't go through.";

const SILENT_MINUTES = `${SILENT_MS / 60_000} minutes`;
const TRIED_AGAIN = `Heard nothing from the model for ${SILENT_MINUTES}, so tried again`;

const NOT_HIM = "If a note says the user interrupted your last turn, that was Chitti: he didn't stop you.";

export const CARRY_ON = `Chitti restarted for an update and stopped you between two calls. ${NOT_HIM} Every call you have a result for really happened, and a call marked as not run didn't. Carry on from exactly there with the same job: make the call that didn't run, and never repeat one that did. Chrome kept your tabs and everything typed in them, but the browser script started fresh, so list the open tabs and pick yours; don't reload it. Workers you gave a task carry on too, and their reports still come to you. Say nothing about the restart. If you were only waiting, end this turn with [quiet].`;

export const WORKER_CARRY_ON = `Chitti restarted for an update and stopped you between two calls. ${NOT_HIM} Every call you have a result for really happened, and a call marked as not run didn't. Carry on from exactly there with the same task: make the call that didn't run, and never repeat one that did. Chrome kept your tabs and everything typed in them, but the browser script started fresh, so list the open tabs and pick yours; don't reload it. Leave the restart out of your report.`;

export const RESUME_AFTER_RESTART =
  "Chitti restarted for an update while you were working, which stopped your last turn partway. Pick up where you left off: first check where things stand (Chrome may have closed, so tabs and typed text can be gone; workers were stopped), then carry on. Don't redo anything that already went through. Check open decisions first. Ask again only if the decision is still needed and the original card closed without an answer.";

export const withHeard = (text: string, heard: string[]) =>
  heard.length
    ? `${text}\n\nThese came in during this turn. Skip any you already read:\n\n${heard.join("\n\n")}`
    : text;

type Trail = {
  add: (step: Step, pendingBrowserId?: string) => void;
  browserFinished: (itemId: string) => void;
  close: () => void;
};

type Update = QueuedMessage & { id: string; read?: true };

type Running = { calls?: Session; endWaits?: ToolServer["endWaits"] };

type Manager = Running & {
  thread: string;
  privateToChat?: boolean;
  messageId?: string;
  postSaidSoFar?: (startsOver: boolean) => void;
  subscription: Subscription;
  session: string | null;
  controller: AbortController;
  reports: Set<{ text: string; reportId?: string; accepted?: boolean }>;
  claims: Set<string>;
  updates: Set<Update>;
  steering?: Promise<void>;
  told: Set<string>;
  telling?: true;
  reportId?: string;
  steppedAside?: true;
  routineRunIds?: readonly string[];
  request?: { text: string; itemId: string | null; images: string[] };
  answerId?: string;
  startedWork?: true;
  leave?: () => void;
};

type Worker = Running & {
  id: string;
  origin: RunOrigin;
  name: string;
  kind: WorkerKind;
  task: string;
  session: string | null;
  controller: AbortController;
  trail: Trail;
  quiet: boolean;
  moved?: true;
  wentSilent?: true;
  revision: number;
  claims: Set<string>;
  briefs: Set<string>;
  login?: string;
  told: Set<string>;
  answers: { id: string; text: string }[];
  telling?: true;
  routineRunIds: readonly string[];
  carriesOn?: boolean;
  leave?: () => void;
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
  workerClaims: Map<string, Set<string>>;
  shown: boolean;
  routineRunIds: Set<string>;
  ranRoutine?: true;
  routineOutcome?: RunOutcome;
  postedForRuns: Set<string>;
  failureItemId?: string;
  signalTurn?: SignalTurn;
  stopped?: boolean;
  reset?: true;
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

export type WorkRequest = { brief: string; helper?: string; label?: string };

type Context = { usedTokens: number; windowTokens: number | null };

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

function threadFor(origin: RunOrigin): string {
  const routineId = routineOf(origin);
  return routineId ? routineThread(routineId) : MANAGER_THREAD;
}

const forMainSession = (origin: RunOrigin) => startedByHim(origin) && threadFor(origin) === MANAGER_THREAD;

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

const newBusy = (turnId: string, origin: RunOrigin, subscription: Subscription): Busy => ({
  turnId,
  origin,
  subscription,
  status: "completed",
  tokens: 0,
  manager: null,
  workers: new Map(),
  workerClaims: new Map(),
  shown: false,
  routineRunIds: new Set(),
  postedForRuns: new Set(),
});

const unread = ({ updates }: Manager) => [...updates].filter(({ read }) => !read);

function stoppedTurn(b: Busy): StoppedTurn {
  const cutOff = b.manager?.controller.signal.aborted && !b.manager.steppedAside;
  const manager = cutOff ? null : b.manager;
  return {
    turnId: b.turnId,
    runs: [...b.routineRunIds],
    postedForRuns: [...b.postedForRuns],
    manager:
      manager?.request && (manager.startedWork || !(manager.answerId || manager.reportId))
        ? {
            origin: b.origin,
            runs: [...(manager.routineRunIds ?? [])],
            privateToChat: manager.privateToChat === true,
            heard: unread(manager).map(({ text }) => text),
            heardImages: unread(manager).flatMap(({ images }) => images),
            again: manager.startedWork ? null : manager.request,
          }
        : null,
    workers: Object.fromEntries(
      [...b.workers.values()]
        .filter((worker) => !worker.quiet && !worker.controller.signal.aborted)
        .map((worker) => [worker.id, { origin: worker.origin, runs: [...worker.routineRunIds] }]),
    ),
  };
}

type WorkerDone = { report: string; status: TurnResult["status"]; event: Extract<EventBody, { type: "work.ended" }> };

type ManagerWait = { at: number | null; timer: ReturnType<typeof setTimeout> | null };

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
  const usageOf = ({ logins }: Pick<Crew, "logins">) => ({
    claude: logins.claude && accessOf(logins.claude.id).limits,
    codex: logins.codex && accessOf(logins.codex.id).limits,
  });
  const modelsOf = (botId: string) => log.state().bots[botId]?.bot.models;
  function codingModel(botId: string, requested?: "astra") {
    const ready = crew(botId);
    if (requested && ready.logins.codex) return requested;
    return selectCoder(ready.workers, usageOf(ready), Date.now(), modelsOf(botId)?.engineering);
  }
  const managerComputer = (subscription: string, bot: Bot) =>
    harnesses[subscription]?.computerUse === true && bot.screenAccess?.mac !== false;
  const sessions = deps.sessions ?? sessionsInMemory();
  const isPaused = (botId: string) => log.state().bots[botId]?.bot.paused === true;
  const holdTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const answerRetries = new Map<string, ReturnType<typeof setTimeout>>();
  const managerWaits = new Map<string, ManagerWait>();
  const outagesInARow = new Map<string, number>();
  const wentSilent = new Set<string>();
  const deferredSignals = new Map<string, SignalTurn>();
  const privateNextTurn = new Set<string>();
  const openTrails = new Map<string, string>();
  const active = new Map<Promise<unknown>, { controller: AbortController; calls?: Session }>();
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
  ) {
    setQueue(botId, [
      ...queued(botId),
      {
        text,
        itemId,
        images,
        ...(origin.type === "chat" ? {} : { origin }),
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

  function hasOpenRun(botId: string, b: Busy): boolean {
    const open = (ids?: string[]) => ids?.some((id) => b.routineRunIds.has(id)) ?? false;
    return (
      b.workers.size > 0 ||
      (b.signalTurn !== undefined && deferredSignals.get(botId) === b.signalTurn) ||
      queued(botId).some((message) => open(message.routineRunIds)) ||
      held(botId).some((report) => typeof report !== "string" && open(report.routineRunIds))
    );
  }

  function canContinue(botId: string, b: Busy, origin: RunOrigin): boolean {
    return (
      originKey(b.origin) === originKey(origin) ||
      (startedByHim(origin) && (startedByHim(b.origin) || hasOpenRun(botId, b)))
    );
  }

  const isTakenOver = (botId: string) =>
    Object.values(log.state().cards).some((card) => card.botId === botId && card.status === "open" && card.heldBy);

  const heHasItsScreen = (botId: string) =>
    isTakenOver(botId) || Object.values(log.state().takeOvers).some(({ botIds }) => botIds.includes(botId));

  function stepAside(botId: string, manager: Manager) {
    if (manager.steppedAside || manager.controller.signal.aborted || isTakenOver(botId)) return;
    manager.steppedAside = true;
    void letGo(manager, manager.controller, STEPS_ASIDE);
  }

  async function letGo({ calls, endWaits }: Running, controller: AbortController, reason: string) {
    endWaits?.(reason);
    await calls?.leave(reason, LONG_CALL_MS);
    controller.abort();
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
    workerReport = false,
    routine?: RunRequest,
    origin: RunOrigin = CHAT_ORIGIN,
    reportId?: string,
  ) {
    if (closed) {
      if (typeof message === "string" && !reportId)
        queue(botId, message, itemId, images, workerReport, routine, origin);
      return;
    }
    const compaction = compacting.get(botId);
    if (compaction) {
      compaction.controller.abort();
      await compaction.done;
    }
    const active = busy.get(botId);
    const manager = active?.manager;
    const joins =
      active &&
      (!manager || manager.thread === threadFor(origin)) &&
      (canContinue(botId, active, origin) || (manager && origin.type === "chat"));
    if (reportId && (!manager || isPaused(botId) || !joins)) {
      drain(botId);
      return;
    }
    if (isPaused(botId) || (routine && active)) {
      if (typeof message === "string") queue(botId, message, itemId, images, workerReport, routine, origin);
      return;
    }
    if (typeof message !== "string" && active) return;
    if (typeof message === "string" && active && !joins) {
      queue(botId, message, itemId, images, workerReport, routine, origin);
      drain(botId);
      return;
    }
    if (manager) {
      if (typeof message !== "string") return;
      const text = message;
      const source = itemId ? log.state().bots[botId]?.items.findLast((i) => i.id === itemId) : null;
      const canSteer =
        !manager.controller.signal.aborted &&
        manager.session &&
        readyAt(accessOf(manager.subscription.id), Date.now()) <= Date.now() &&
        !isSkill(botId, itemId);
      const report = workerReport && canSteer ? { text, reportId, accepted: false } : null;
      if (report) manager.reports.add(report);
      if (
        canSteer &&
        (text.startsWith("[Phone]") || origin.type === "card" || (source?.kind === "user" && source.privateToChat))
      )
        manager.privateToChat = true;
      const input =
        canSteer && !workerReport
          ? { id: deps.newId(), text, itemId, images, ...(routine ? { routine } : {}), origin }
          : null;
      if (input) manager.updates.add(input);
      const previous = manager.steering;
      const delivery = Promise.withResolvers<void>();
      manager.steering = delivery.promise;
      try {
        if (previous) await previous;
        if (closed || (input && !manager.updates.has(input))) return;
        const update =
          text +
          (workerReport ? "" : listNote(log.state(), botId)) +
          (source?.kind === "user" ? othersWorking(log.state(), botId) : "");
        const steeredInto = busy.get(botId);
        const accepted =
          canSteer && steeredInto?.manager === manager && !manager.controller.signal.aborted
            ? await harnesses[manager.subscription.id]!.steer(
                manager.session!,
                update,
                images,
                input?.id ?? reportId,
              ).catch(() => false)
            : false;
        if (closed || (input && !manager.updates.has(input))) return;
        if (input && !accepted) manager.updates.delete(input);
        const steered = accepted && (!manager.controller.signal.aborted || steeredInto?.stopped === true);
        if (steered) {
          if (report) {
            report.accepted = true;
            if (reportId) beginReport(botId, reportId);
          }
          if (manager.reportId && input) retainCorrection(botId, manager.reportId, input);
        }
        if (!steered && (!report || manager.reports.delete(report))) {
          if (!reportId) queue(botId, text, itemId, images, workerReport, routine, origin);
          drain(botId);
        }
      } finally {
        delivery.resolve();
        if (manager.steering === delivery.promise) manager.steering = undefined;
      }
      return;
    }
    if (managerWaits.has(botId) || !crew(botId).manager) {
      if (typeof message === "string") queue(botId, message, itemId, images, workerReport, routine, origin);
      else deferredSignals.set(botId, message);
      drain(botId);
      return;
    }
    startManager(botId, message, itemId, images, undefined, false, workerReport, routine, undefined, origin);
  }

  function isSkill(botId: string, itemId: string | null) {
    const source = itemId ? log.state().bots[botId]?.items.findLast(({ id }) => id === itemId) : null;
    return source?.kind === "user" && !!installedSkillInvocation(botFolder(deps.home, botId), source.text);
  }

  function acknowledgeAnswer(botId: string, answerId: string, manager: Manager) {
    const waiting = queued(botId);
    const answer = waiting.find((message) => message.answerId === answerId);
    if (!answer) return;
    if (helpersWaitFor(botId, answer)) return markRead(botId, answerId, readKey(manager));
    const queue = waiting.filter((message) => message.answerId !== answerId);
    setQueue(botId, queue);
  }

  const readKey = ({ subscription, session }: Manager) => (session ? sessionKey(subscription.id, session) : "");

  function markRead(botId: string, id: string, reader: string) {
    const queue = queued(botId);
    const index = queue.findIndex((entry) => entry.answerId === id || entry.reportId === id);
    const entry = queue[index];
    if (!entry || !reader || entry.readIn?.includes(reader)) return;
    setQueue(botId, queue.toSpliced(index, 1, { ...entry, readIn: [...(entry.readIn ?? []), reader] }));
  }

  function bringBack(botId: string, ids: (string | undefined)[]) {
    const queue = queued(botId);
    const isBack = (entry: QueuedMessage) => entry.readIn && ids.includes(entry.answerId ?? entry.reportId);
    if (queue.some(isBack))
      setQueue(
        botId,
        queue.map((entry) => (isBack(entry) ? { ...entry, readIn: undefined } : entry)),
      );
  }

  const helperHasRead = ({ login, session }: Worker, { readIn }: QueuedMessage) =>
    !!login && !!session && readIn?.includes(sessionKey(login, session)) === true;

  const helpersWaitFor = (botId: string, entry: QueuedMessage) =>
    !!entry.answerId && helpersAsking(botId, entry.answerId).some((helper) => !helperHasRead(helper, entry));

  async function tellManager(botId: string, manager: Manager) {
    if (manager.telling) return;
    manager.telling = true;
    try {
      while (!closed && manager.session && !manager.controller.signal.aborted) {
        const b = busy.get(botId);
        if (b?.manager !== manager || readyAt(accessOf(manager.subscription.id), Date.now()) > Date.now()) return;
        const next = queued(botId).find((entry) => {
          const origin = queuedOrigin(entry);
          return (
            entry.answerId &&
            entry.answerId !== manager.answerId &&
            !manager.told.has(entry.answerId) &&
            !entry.readIn?.includes(readKey(manager)) &&
            threadFor(origin) === manager.thread &&
            (manager.thread !== MANAGER_THREAD || canContinue(botId, b, origin)) &&
            !isSkill(botId, entry.itemId)
          );
        });
        if (!next?.answerId) return;
        if (manager.steering) {
          await manager.steering;
          continue;
        }
        const delivery = Promise.withResolvers<void>();
        manager.steering = delivery.promise;
        const text = answerInput({ answerId: next.answerId, text: next.text + helpersTold(botId, next.answerId) });
        const accepted = await harnesses[manager.subscription.id]!.steer(
          manager.session,
          text,
          next.images,
          next.answerId,
        ).catch(() => false);
        if (accepted) {
          manager.told.add(next.answerId);
          manager.privateToChat = true;
        }
        delivery.resolve();
        if (manager.steering === delivery.promise) manager.steering = undefined;
        if (!accepted) return;
      }
    } finally {
      manager.telling = undefined;
    }
  }

  const answeredCard = (answerId: string) =>
    answerId.startsWith("card:") ? log.state().cards[answerId.slice(5)] : undefined;

  function helpersAsking(botId: string, answerId: string): Worker[] {
    const card = answeredCard(answerId);
    if (!card || card.type === "approval") return [];
    const workers = busy.get(botId)?.workers;
    return askersOf(card.waiter).flatMap(({ worker, workId }) => {
      const helper = workers?.get(worker);
      return helper?.id === workId && !helper.quiet ? [helper] : [];
    });
  }

  function helpersTold(botId: string, answerId: string): string {
    const names = helpersAsking(botId, answerId).map(({ name }) => workerLabel(name));
    return names.length
      ? ` ${andList(names)} asked this, ${names.length === 1 ? "is" : "are"} still working and got the answer too. Leave that work there, and pass the answer on only if a report says it's missing.`
      : "";
  }

  function giveHelpers(botId: string) {
    for (const entry of queued(botId)) {
      const { answerId, text } = entry;
      if (!answerId) continue;
      for (const helper of helpersAsking(botId, answerId)) {
        if (helper.told.has(answerId) || helperHasRead(helper, entry)) continue;
        helper.told.add(answerId);
        helper.answers.push({ id: answerId, text });
        void tellHelper(botId, helper);
      }
    }
  }

  async function tellHelper(botId: string, helper: Worker) {
    if (helper.telling) return;
    helper.telling = true;
    try {
      while (helper.answers.length && helper.session && helper.login && !closed) {
        if (helper.controller.signal.aborted || busy.get(botId)?.workers.get(helper.name) !== helper) return;
        const { id, text } = helper.answers[0]!;
        const input = answerInput({ answerId: id, text });
        if (!(await harnesses[helper.login]!.steer(helper.session, input, [], id).catch(() => false))) return;
        helper.answers.shift();
        helper.task += `\n${input}`;
      }
    } finally {
      helper.telling = undefined;
    }
  }

  function managerSession(
    botId: string,
    thread: string,
    { id, harness }: Pick<Subscription, "id" | "harness">,
  ): string | null {
    const s = log.state().bots[botId];
    return harness === "codex" || thread !== MANAGER_THREAD
      ? (s?.threads?.[thread]?.sessions[id] ?? null)
      : (s?.sessions[id]?.session ?? null);
  }

  function forgetThread(botId: string, thread: string) {
    for (const login of Object.keys(log.state().bots[botId]?.threads?.[thread]?.sessions ?? {}))
      keepThread(botId, thread, login, null);
  }

  async function runHarness(
    botId: string,
    worker: string | undefined,
    login: string,
    owner: Running,
    controller: AbortController,
    ...[request, emit]: Parameters<Harness["run"]>
  ) {
    const harness = harnesses[login]!;
    const calls = deps.safePoint?.open(botId, worker, harness.name === "codex");
    const silence = new AbortController();
    let quietIsNormal = false;
    const listening = watchSilence({
      clock: deps.silenceClock,
      isExpected: () => quietIsNormal || !calls || calls.inCall() || heHasItsScreen(botId),
      onSilent() {
        if (closed || controller.signal.aborted) return;
        deps.report?.(
          `${botId}: ${worker ?? "manager"} on ${login} (${request.model}) sent nothing for ${SILENT_MINUTES}`,
        );
        void calls?.leave(WENT_SILENT, 0);
        silence.abort();
      },
    });
    const run = harness.run(
      {
        ...request,
        calls,
        heard(normal) {
          quietIsNormal = normal;
          listening.heard();
        },
        signal: AbortSignal.any([controller.signal, silence.signal]),
      },
      (event) => {
        if (event.type !== "limits") listening.heard();
        emit(event);
      },
    );
    active.set(run, { controller, calls });
    owner.calls = calls;
    owner.endWaits = request.tools.endWaits;
    try {
      const result = await run;
      if (silence.signal.aborted && !controller.signal.aborted && result.status !== "completed")
        return {
          ...result,
          status: "failed" as const,
          error: `The model sent nothing for ${SILENT_MINUTES}.`,
          failure: "silent" as const,
        };
      return calls?.turnedAway() ? { ...result, status: "interrupted" as const, error: null } : result;
    } finally {
      listening.stop();
      active.delete(run);
      calls?.close();
    }
  }

  type Gap = { since?: number; except?: ReadonlySet<string | null> };

  const recordOf = (botId: string, { since, except }: Gap, tabs?: readonly Tab[]) =>
    sessionRecord({
      state: log.state(),
      botId,
      since,
      except,
      tabs,
      files: recentFiles(botFolder(deps.home, botId)),
    });

  async function recordWithTabs(botId: string, gap: Gap): Promise<string> {
    const tabs = await deps.tabs?.(botId).catch((error: unknown) => {
      deps.report?.(`${botId}: couldn't list the open tabs: ${error}`);
      return [];
    });
    return recordOf(botId, gap, tabs);
  }

  const sessionKey = (login: string, session: string) => `${login}:${session}`;

  function tellSession(
    botId: string,
    thread: string,
    login: string,
    session: string,
    { standing, role, seq }: { standing: string; role: string; seq: number },
  ) {
    sessions.tell({
      session: sessionKey(login, session),
      botId,
      thread,
      standing: fingerprint(standing),
      role: fingerprint(role),
      seq,
      at: Date.now(),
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
    const reader = crew(botId).manager;
    const isRead = (message: QueuedMessage) => {
      const session = reader && managerSession(botId, threadFor(queuedOrigin(message, b?.origin)), reader);
      return !!session && message.readIn?.includes(sessionKey(reader.id, session)) === true;
    };
    const waiting = pending.filter(
      (message) =>
        !message.answerHarness &&
        !message.answerAcceptedBy?.length &&
        (b?.manager || !isRead(message) || helpersWaitFor(botId, message)) &&
        (!message.routineRunIds || message.routineRunIds.some((id) => b?.routineRunIds.has(id))),
    );
    if (waiting.length !== pending.length) setQueue(botId, waiting);
    const now = Date.now();
    const selected = crew(botId, now);
    const pausedNow = isPaused(botId);
    const signal = pausedNow ? undefined : deferredSignals.get(botId);
    const retryingSignal = Boolean(signal && b?.signalTurn === signal);
    const held = b && hasOpenRun(botId, b);
    const ready = waiting.filter(
      (message) =>
        !isRead(message) &&
        (!held ||
          message.routineRunIds ||
          (!message.routine && canContinue(botId, b, queuedOrigin(message, b.origin)))) &&
        (message.answerRetry?.at ?? 0) <= now &&
        selected.manager,
    );
    const his = ready.find((message) => forMainSession(queuedOrigin(message, b?.origin)));
    const next = pausedNow ? undefined : (his ?? ready[0]);
    const answerId = next?.answerId;
    giveHelpers(botId);
    if (b?.manager) {
      void tellManager(botId, b.manager);
      if (next && next === his && b.manager.thread !== MANAGER_THREAD) stepAside(botId, b.manager);
      return;
    }
    if ((!next && !signal) || !selected.manager) {
      settle(botId);
      if (!pausedNow) {
        const due = waiting.filter((message) => (message.answerRetry?.at ?? 0) <= now);
        const retryAt = waiting.reduce(
          (earliest, message) => {
            const delayed = message.answerRetry?.at ?? 0;
            const at = delayed > now ? delayed : (selected.retryAt ?? Infinity);
            return Math.min(earliest, at);
          },
          signal ? (selected.retryAt ?? Infinity) : Infinity,
        );
        if (!selected.manager && (due.length || signal)) {
          waitForManager(
            botId,
            retryAt < Infinity ? retryAt : null,
            due.some(
              (message) =>
                message.itemId !== null || message.answerId || message.origin?.type === "card" || message.workerReport,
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
    if (b && !held) endRoutineRuns(botId, b);
    if (next) {
      const origin = queuedOrigin(next, b?.origin);
      if (b && !next.routineRunIds && !canContinue(botId, b, origin)) {
        settle(botId);
        if (!busy.has(botId)) drain(botId);
        return;
      }
      if (next.reportId) beginReport(botId, next.reportId);
      else if (!answerId) setQueue(botId, waiting.toSpliced(waiting.indexOf(next), 1));
      const corrections = next.reportUpdates ?? [];
      if (corrections.some((entry) => entry.privateToChat)) privateNextTurn.add(botId);
      startManager(
        botId,
        withUpdates(next.text, corrections) + (answerId ? helpersTold(botId, answerId) : ""),
        next.itemId,
        [...next.images, ...corrections.flatMap((entry) => entry.images)],
        answerId,
        next.resume,
        next.workerReport,
        next.routine,
        next.routineRunIds,
        origin,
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
    const tasks = cutOff(botId);
    setCutOff(botId, []);
    const told = tasks.length
      ? ` ${tasks.length === 1 ? "Your worker was" : "Your workers were"} stopped in the middle of ${tasks.map((t) => `"${clip(t, 200)}"`).join(" and ")}; hand ${tasks.length === 1 ? "it" : "them"} back with work if ${tasks.length === 1 ? "it still needs" : "they still need"} doing.`
      : "";
    runManager(
      botId,
      message + told,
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
        if ((answerId || (reportId && (result === "crashed" || result === "unconfirmed"))) && !isPaused(botId)) {
          const waiting = queued(botId);
          const index = waiting.findIndex((entry) =>
            answerId ? entry.answerId === answerId : entry.reportId === reportId,
          );
          if (index >= 0 && !(answerId && waiting[index]!.readIn?.length)) {
            const pending = waiting[index]!;
            const count = pending.answerRetry?.count ?? 0;
            if (result !== "unconfirmed" && count < MAX_ANSWER_RETRIES) {
              const at = Date.now() + (deps.answerRetryMs ?? (reportId ? 1000 * 2 ** count : BLOCKED_RETRY_MS));
              const again = { ...pending, readIn: undefined, answerRetry: { count: count + 1, at } };
              setQueue(botId, waiting.toSpliced(index, 1, again));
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
      const movesSession =
        threadFor(current.origin) !== threadFor(origin) || startedByHim(current.origin) !== startedByHim(origin);
      if (current.subscription.id !== subscription.id || movesSession) {
        current.subscription = subscription;
        if (movesSession) current.origin = origin;
        if (current.shown) turnStarted(botId, current);
      }
      if (!quiet) show(botId, current);
      return current;
    }
    const fresh = newBusy(deps.newId(), origin, subscription);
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
    const failure = outcome.status === "failed" && b.failureItemId ? { itemId: b.failureItemId } : undefined;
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
    if (!b || b.manager || hasOpenRun(botId, b)) return;
    endRoutineRuns(botId, b);
    busy.delete(botId);
    deps.leases.releaseAll(botId);
    const failure = b.status === "failed" && b.failureItemId && !b.stopped ? { itemId: b.failureItemId } : undefined;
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
    const kept = log.state().bots[botId]?.items.findLast((item) => item.id === firstId);
    let current: { id: string; steps: Step[]; open: boolean } | null =
      kept?.kind === "steps" ? { id: kept.id, steps: [...kept.steps], open: true } : null;
    const opened = current ? [current] : [];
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
        if (step.kind !== "browse" || step.title !== "Used Chrome") return;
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
      current.limits = blockedAt(current.limits, harnesses[id]!.name, now);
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
      bringBack(botId, [reportId]);
      if (typeof message !== "string") deferredSignals.set(botId, message);
      else if (!pendingAnswer && !reportId)
        setQueue(botId, [
          {
            text: message,
            origin,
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
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const included = new Set([itemId, ...(pendingAnswer?.reportUpdates?.map((entry) => entry.itemId) ?? [])]);
    const source = itemId ? s.items.findLast((item) => item.id === itemId && item.kind === "user") : null;
    const reply = timing ?? (source ? startReply(source.id, source.at, nowAtStart, startedAt) : null);
    const signalTurn = typeof message === "string" ? null : message;
    const openBrowser =
      deps.browser && s.bot.screenAccess?.browser !== false ? () => deps.browser!(botId).catch(() => null) : null;
    const signalBrowser = signalTurn && openBrowser ? await openBrowser() : null;
    const owner = busy.get(botId)?.manager;
    if (closed || (reserved ? owner !== reserved || reserved.controller.signal.aborted : owner)) {
      if (signalTurn && reserved?.steppedAside && !closed) deferredSignals.set(botId, signalTurn);
      releaseReservation();
      return;
    }
    const previousRuns = signalTurn?.runIds() ?? [];
    const built = typeof message === "string" ? message : message.text(retrying || fresh);
    if (built === null) {
      releaseReservation();
      return;
    }
    const skill = source?.kind === "user" ? installedSkillInvocation(cwd, source.text) : null;
    const text = skill
      ? `Read and follow \`.agents/skills/${skill.name}/SKILL.md\`. Use the text after \`${skill.command}\` in Kausthubh's message as the task.\n\n${built}`
      : built;
    const from = signalTurn?.origin() ?? origin;
    const thread = threadFor(from);
    const routineId = routineOf(from);
    const keepsPartialReply = !routineId && !signalTurn;
    const ownRoutine = routineId ? log.state().routines[routineId] : undefined;
    const routineTitle = routine?.title ?? ownRoutine?.title;
    const label = signalTurn?.label() ?? (routineTitle ? { routine: routineTitle } : null);
    const startsRun = !reserved && !reportRunIds?.length && (signalTurn ? !previousRuns.length : routine !== undefined);
    if (startsRun) forgetThread(botId, thread);
    const session = fresh ? null : managerSession(botId, thread, subscription);
    const b = enter(botId, subscription, from, signalTurn !== null);
    if (!reserved) b.stopped = false;
    if (routine && startsRun) {
      const id = deps.newId();
      log.append({ type: "routine.run.started", id, botId, ...routine });
      b.routineRunIds.add(id);
    }
    for (const id of previousRuns) b.routineRunIds.delete(id);
    for (const id of signalTurn?.runIds() ?? []) b.routineRunIds.add(id);
    if (signalTurn) b.signalTurn = signalTurn;
    const routineRunIds =
      signalTurn?.runIds() ??
      (startsRun ? [...b.routineRunIds] : (reportRunIds ?? []).filter((id) => b.routineRunIds.has(id)));
    if (b.shown && log.state().bots[botId]?.turn?.stopped) turnStarted(botId, b);
    const privateCarry = privateNextTurn.delete(botId);
    const manager: Manager = {
      thread,
      privateToChat:
        reserved?.privateToChat ||
        !!answerId ||
        origin.type === "card" ||
        built.startsWith("[Phone]") ||
        (source?.kind === "user" && source.privateToChat === true) ||
        privateCarry,
      updates: new Set(),
      reportId,
      subscription,
      session,
      controller: reserved?.controller ?? new AbortController(),
      told: new Set(),
      reports: new Set(),
      claims: reserved?.claims ?? new Set(),
      routineRunIds,
      request: { text: built, itemId, images },
      answerId,
    };
    b.manager = manager;
    let accepted = false;
    let startedWork = false;
    let answerAccepted = false;
    const acceptAnswer = () => {
      if (!answerId || answerAccepted || closed) return;
      answerAccepted = true;
      acknowledgeAnswer(botId, answerId, manager);
    };
    const trail = stepTrail(botId, "manager", routineRunIds, openTrails.get(botId));
    openTrails.delete(botId);
    let messageId = deps.newId();
    manager.messageId = messageId;
    const said: string[] = [];
    let writing = "";
    let saidItemId: string | null = null;
    let split = { itemId: "", at: 0 };
    const afterSplit = (itemId: string, text: string) => (itemId === split.itemId ? text.slice(split.at) : text);
    const keepOnlyLastText = (itemId: string) => {
      if (saidItemId !== null && saidItemId !== itemId)
        for (const earlier of said.splice(0)) trail.add({ kind: "think", title: clip(earlier, 280) });
      saidItemId = itemId;
    };
    const saying = (last: string) =>
      [...said, last]
        .map((part) => part.trim())
        .filter(Boolean)
        .join("\n\n");
    const postSaidSoFar = (last = writing) => {
      const message = saying(last);
      if (!message || closed) return;
      said.splice(0);
      writing = writing.slice(last.length);
      recordRoutineStep(botId, routineRunIds, message);
      for (const id of routineRunIds) b.postedForRuns.add(id);
      const call = source?.kind === "user" && source.spoken ? liveCall(log.state(), botId) : null;
      log.append({
        type: "item.added",
        item: {
          kind: "bot",
          id: messageId,
          botId,
          at: Date.now(),
          text: message,
          ...(manager.privateToChat ? { privateToChat: true as const } : {}),
          ...(call && !call.assistant ? { onCall: call.id } : {}),
          harness,
          ...(label ?? {}),
        },
      });
      deps.live({ botId, itemId: messageId, text: null });
      messageId = deps.newId();
      manager.messageId = messageId;
    };
    manager.postSaidSoFar = (startsOver) => {
      if (closed || !keepsPartialReply) return;
      const above = startsOver || b.stopped ? writing : finishedPart(writing);
      if (writing && saidItemId)
        split = { itemId: saidItemId, at: (saidItemId === split.itemId ? split.at : 0) + above.length };
      postSaidSoFar(above);
      if (writing) deps.live({ botId, itemId: messageId, text: saying(writing) });
    };
    const setAsideWords = () => {
      for (const text of [...said.splice(0), writing])
        if (text.trim()) trail.add({ kind: "think", title: clip(text, 280) });
      writing = "";
    };
    let context: Context | null = null;
    let firstTextAt: number | null = null;
    let firstStream: { id: string; timing: ReplyTiming } | null = null;

    const browser = signalTurn ? signalBrowser : openBrowser ? await openBrowser() : null;
    const computer = managerComputer(login, s.bot);
    if (closed) return;
    const stateAtStart = log.state();
    const currentBot = stateAtStart.bots[botId]?.bot ?? s.bot;
    const standing = managerInstructions(currentBot, cwd, managerComputer(login, currentBot));
    const role = currentBot.job;
    const told = session ? sessions.told(sessionKey(login, session)) : null;
    const lastTold = sessions.last(botId, thread);
    const missed = !session || (lastTold !== null && lastTold.session !== sessionKey(login, session));
    const gap = { since: told?.at, except: included };
    const background = routineId
      ? session
        ? ""
        : routineBriefing(stateAtStart, botId, routineId, !routineRunIds.length || workerReport)
      : missed && recordOf(botId, gap)
        ? await recordWithTabs(botId, gap)
        : "";
    if (closed) return;
    const briefing = { standing, role, seq: stateAtStart.seq };
    manager.leave = () => {
      setAsideWords();
      if (manager.session && manager.startedWork) tellSession(botId, thread, login, manager.session, briefing);
    };

    const harnessAt = performance.now();
    const result: TurnResult = await runHarness(
      botId,
      undefined,
      login,
      manager,
      manager.controller,
      {
        session,
        cwd,
        instructions: standing + jobText(role) + memoryText(stateAtStart, botId),
        text:
          text +
          (itemId ? "" : `\n[Now: ${fullTime(nowAtStart)}]`) +
          (routineId ? "" : staleCards(stateAtStart, botId)) +
          listNote(stateAtStart, botId) +
          (source?.kind === "user" && !source.spoken ? leftOpen(stateAtStart, botId) : "") +
          (source?.kind === "user" && source.spoken && !liveCall(stateAtStart, botId) ? CALL_OVER : "") +
          othersWorking(stateAtStart, botId) +
          background +
          (session ? changedInstructions(told, standing, role) : "") +
          (routineId ? "" : elsewhereSince(stateAtStart, botId, told, missed)) +
          (reportId && retrying
            ? "\nRecovered worker report. This is prior evidence, not a new request or approval. Check work_status and any newer user messages before continuing."
            : "") +
          (retrying
            ? `\nThe previous attempt may have started this request. ${NOT_HIM} Check search and the current state before continuing. Do not repeat actions that already succeeded.`
            : ""),
        effort: source?.kind === "user" && source.spoken ? callEffort(s.bot.models?.effort) : s.bot.models?.effort,
        model: harness === "codex" ? "astra" : "opus",
        images,
        ...(answerId ? { answerId } : {}),
        tools: deps.tools(botId, "manager"),
        openWork: () => openWork(log.state(), botId),
        browser,
        computer,
        scripts: scriptsOf(currentBot),
        signal: manager.controller.signal,
      },
      (event) => {
        if (closed || b.reset) return;
        accepted = true;
        if (
          event.type === "accepted" ||
          (!answerId && (event.type === "text" || event.type === "step" || event.type === "context"))
        ) {
          startedWork = manager.startedWork = true;
          if (reportId) markRead(botId, reportId, readKey(manager));
        }
        switch (event.type) {
          case "read": {
            const update = [...manager.updates].find(({ id }) => id === event.id);
            if (update) update.read = true;
            else markRead(botId, event.id, readKey(manager));
            return;
          }
          case "accepted":
            acceptAnswer();
            void tellManager(botId, manager);
            return;
          case "session": {
            manager.session = event.session;
            void tellManager(botId, manager);
            if (harness === "codex" || routineId) {
              keepThread(botId, thread, login, event.session);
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
              const text = afterSplit(event.itemId, liveWithoutTags(event.text));
              writing = "";
              if (mayBecomeQuiet(text) || relayOnly(text)) return;
              if (text.trim()) keepOnlyLastText(event.itemId);
              writing = text;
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
            const text = afterSplit(event.itemId, withoutTags(event.text));
            writing = "";
            if (!isQuiet(text) && !relayOnly(text)) {
              keepOnlyLastText(event.itemId);
              show(botId, b);
              said.push(text);
              if (event.itemId === split.itemId) postSaidSoFar();
            } else if (isQuiet(text) && label && !answerId && !manager.updates.size) setAsideWords();
            deps.live({ botId, itemId: messageId, text: said.length ? saying("") : null });
            return;
          }
          case "step":
            trail.add(event.step, event.browserPending ? event.itemId : undefined);
            void tellManager(botId, manager);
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
    const silent = failure === "silent";
    if (unconfirmed || result.status === "completed") startedWork = true;
    const steppedAside = manager.steppedAside && result.status !== "completed" && !b.stopped && !isPaused(botId);
    const isOut = failure !== null && !manager.controller.signal.aborted && takeOut(login, failure);
    const outages = failure === "outage" && startedWork ? (outagesInARow.get(botId) ?? 0) + 1 : 0;
    const triesAgain =
      isOut || (failure === "outage" && outages <= MAX_OUTAGE_RETRIES) || (silent && !wentSilent.has(botId));
    if (!triesAgain) wentSilent.delete(botId);
    else if (silent) wentSilent.add(botId);
    if (outages && triesAgain) outagesInARow.set(botId, outages);
    else if (startedWork && !silent) outagesInARow.delete(botId);
    const usedSession = result.session || manager.session;
    if (result.status === "completed") acceptAnswer();
    for (const id of manager.told)
      if (result.status === "completed" || (result.status === "failed" && answeredCard(id)?.type === "approval"))
        acknowledgeAnswer(botId, id, manager);
    const unfinished = [
      reportId,
      ...[...manager.told].filter((id) => answeredCard(id)?.type !== "approval"),
      ...[...manager.reports].map((report) => report.reportId),
    ];
    b.status = b.stopped ? "interrupted" : result.status;
    if (b.reset) {
      said.splice(0);
      writing = "";
    } else if (harness === "claude" && !routineId && result.status !== "failed") compactWhenIdle(botId);
    if (triesAgain || steppedAside || (!keepsPartialReply && result.status !== "completed")) setAsideWords();
    if (!keepsPartialReply) writing = "";
    if (silent && triesAgain && !steppedAside && !b.stopped) trail.add({ kind: "tool", title: TRIED_AGAIN });
    postSaidSoFar();
    b.manager = null;
    deps.live({ botId, itemId: messageId, text: null });
    trail.close();
    if (usedSession && !b.reset && (startedWork || result.status !== "failed"))
      tellSession(botId, thread, login, usedSession, briefing);
    const usage = context as Context | null;
    if (usage && harness === "claude" && !routineId && log.state().bots[botId]?.sessions[login])
      log.append({ type: "session.usage", botId, harness, subscription: login, ...usage });

    if (steppedAside) {
      bringBack(botId, [reportId]);
      if (signalTurn) {
        signalTurn.putBack(true, true);
        deferredSignals.set(botId, signalTurn);
        return "deferred";
      }
      const waits = queued(botId).some((entry) =>
        reportId ? entry.reportId === reportId : answerId && entry.answerId === answerId,
      );
      if (!waits)
        setQueue(botId, [
          ...queued(botId),
          {
            text: [built, ...unread(manager).map(({ text }) => text)].join("\n\n"),
            itemId,
            images: [...images, ...unread(manager).flatMap(({ images }) => images)],
            origin: from,
            resume: true,
            ...(workerReport ? { workerReport: true as const } : {}),
            ...(routine ? { routine } : {}),
            ...(routineRunIds.length ? { routineRunIds: [...routineRunIds] } : {}),
          },
        ]);
      return "deferred";
    }
    if (b.stopped || result.status === "interrupted") {
      bringBack(botId, unfinished);
      if (!closed && !manager.controller.signal.aborted && !isPaused(botId)) finishReports(botId, [reportId]);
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
      if (!report.reportId) queue(botId, report.text, null, [], true, undefined, from);
    manager.reports.clear();
    const retry = (newSession: boolean, continueRequest: boolean) => {
      recordRoutineStep(botId, routineRunIds, "Retrying the model call.");
      signalTurn?.putBack(true, true);
      const updates = [...manager.updates];
      if (reportId) for (const input of updates) retainCorrection(botId, reportId, input);
      if (signalTurn) setQueue(botId, [...queued(botId), ...updates.map(({ id: _, read: __, ...input }) => input)]);
      manager.updates.clear();
      const reservation: Manager = {
        thread,
        subscription,
        session: null,
        controller: manager.controller,
        privateToChat: manager.privateToChat,
        told: new Set(),
        updates: new Set(),
        reports: new Set(),
        claims: manager.claims,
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
        from,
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
    if (triesAgain || (!startedWork && anotherLogin && !silent)) {
      if (!isOut && !silent) rest(login);
      deps.report?.(`${botId}: ${login} manager unavailable (${result.error ?? "unknown error"})`);
      if (pendingAnswer && !answerAccepted) {
        const waiting = queued(botId).filter((entry) => entry.answerId !== answerId);
        setQueue(botId, [{ ...pendingAnswer, resume: true }, ...waiting]);
      }
      return retry(false, true);
    }
    if (routineRunIds.length)
      b.routineOutcome = {
        status: "failed",
        reason: silent ? "The model stopped responding." : "The model call failed.",
      };
    signalTurn?.putBack(false, false);
    signalTurn?.done();
    bringBack(botId, unfinished);
    if (pendingAnswer && !answerAccepted) return unconfirmed || silent ? "unconfirmed" : undefined;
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
        text: silent
          ? "The model stopped responding twice, so I stopped. Check what's already done, then tell me to go on."
          : answerAccepted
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
      compacting.has(botId)
    )
      return;
    if (jobOpen(log.state(), botId)) return;
    if (!nearlyFull(session) || crew(botId).manager?.id !== login) return;
    const controller = new AbortController();
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const standing = managerInstructions(s.bot, cwd, managerComputer(login, s.bot));
    const briefing = { standing, role: s.bot.job, seq: log.state().seq };
    const done = claude
      .run(
        {
          session: session.session,
          cwd,
          instructions: standing + jobText(s.bot.job) + memoryText(log.state(), botId),
          model: "opus",
          text: `/compact ${SUMMARY_RULES}`,
          images: [],
          tools: deps.tools(botId, "manager"),
          openWork: () => openWork(log.state(), botId),
          browser: null,
          scripts: scriptsOf(s.bot),
          signal: controller.signal,
        },
        (event) => {
          if (event.type === "limits") recordLimits(login, event.limits);
        },
      )
      .then((result) => {
        if (result.status === "completed") tellSession(botId, MANAGER_THREAD, login, session.session, briefing);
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

  function claim(botId: string, helper: string | undefined, thing: string): string | null {
    const b = busy.get(botId);
    if (!b) return null;
    const mine = helper ? b.workers.get(helper) : b.manager;
    const owner = [...b.workers.values()].find((worker) => worker !== mine && worker.claims.has(thing));
    if (owner) return workerLabel(owner.name);
    if (helper && b.manager?.claims.has(thing)) return "The manager";
    mine?.claims.add(thing);
    return null;
  }

  async function work(botId: string, { brief, helper, label }: WorkRequest): Promise<string> {
    const named = helper?.trim().toLowerCase() || null;
    const b0 = busy.get(botId);
    if (closed || b0?.stopped || isPaused(botId)) return "This turn is stopped or paused. No work started.";
    const running = b0?.workers.get(named ?? "");
    const claims = new Set(pagesIn(brief));
    if (named && !running) for (const thing of b0?.workerClaims.get(named) ?? []) claims.add(thing);
    for (const worker of b0?.workers.values() ?? []) {
      if (worker === running) continue;
      if (
        (!running && worker.briefs.has(brief.trim())) ||
        worker.task.trim() === brief.trim() ||
        [...claims].some((thing) => worker.claims.has(thing))
      )
        return `${workerLabel(worker.name)} is already on this. No new work started. Continue with helper "${worker.name}" or wait for its report.`;
    }
    for (const thing of [...claims, DESKTOP]) b0?.manager?.claims.delete(thing);
    if (named && running) {
      if (running.controller.signal.aborted) return `${named} is stopping. Wait for it to finish before reassigning.`;
      log.append({ type: "work.updated", botId, workId: running.id, update: brief });
      for (const thing of claims) running.claims.add(thing);
      running.briefs.add(brief.trim());
      running.task += `\nUpdate: ${brief}`;
      running.revision++;
      const previous = running.controller;
      running.controller = new AbortController();
      running.controller.signal.addEventListener("abort", () => previous.abort(), { once: true });
      void letGo(running, previous, TASK_CHANGED);
      running.trail.add({ kind: "think", title: `Updated: ${clip(brief, 70)}` });
      return `Updated ${workerLabel(named)}'s assignment to revision ${running.revision}. It will continue after the previous attempt exits.`;
    }
    const kept = named ? workerKind(named) : null;
    if (named && !kept) return `There's no helper named "${named}". Use the name returned by work.`;
    const selected = crew(botId);
    if (kept && !selected.logins[WORKER_HARNESS[kept]])
      return `${workerLabel(named!)} is unavailable. Give the full remaining brief without a helper name.`;
    const kind = kept ?? selectHelper(selected.workers, usageOf(selected), Date.now(), modelsOf(botId)?.helpers);
    if (!kind) return unavailable(selected.retryAt);
    const busyNames = [...(b0?.workers.keys() ?? [])];
    const reserved = new Set(b0?.workerClaims.keys());
    for (const card of Object.values(log.state().cards)) {
      if (card.botId === botId && card.status === "open")
        for (const { worker } of askersOf(card.waiter)) reserved.add(worker);
    }
    const name = freeWorker(kind, busyNames, named, reserved);
    const b = b0 ?? enter(botId, selected.manager!, CHAT_ORIGIN);
    startWorker(botId, b, name, kind, brief, Boolean(named), claims, label);
    const others = busyNames.length
      ? ` ${busyNames.length === 1 ? `${workerLabel(busyNames[0]!)} is` : `${busyNames.map(workerLabel).join(" and ")} are`} still working too.`
      : "";
    return `${workerLabel(name)} is on it. Its report comes back to you automatically as ${workerTag(name)}.${others} To change or continue this job call work with helper "${name}". If only waiting, end this turn now with [quiet]. Never poll or restart it.`;
  }

  function startWorker(
    botId: string,
    b: Busy,
    name: string,
    kind: WorkerKind,
    task: string,
    followUp: boolean,
    claims: Set<string>,
    label?: string,
    before?: { id: string; revision: number; origin: RunOrigin; runs: string[] },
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
    const routineRunIds = before?.runs ?? [...(b.manager?.routineRunIds ?? [])];
    const id = before?.id ?? deps.newId();
    const worker: Worker = {
      id,
      origin: before?.origin ?? b.origin,
      name,
      kind,
      task,
      session: null,
      controller: new AbortController(),
      trail: stepTrail(botId, "worker", routineRunIds, id),
      quiet: false,
      claims,
      briefs: new Set([task.trim()]),
      told: new Set(),
      answers: [],
      revision: before?.revision ?? 0,
      routineRunIds,
      carriesOn: Boolean(before),
    };
    b.workers.set(name, worker);
    b.workerClaims.set(name, claims);
    if (!before) {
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
    }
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
        if (failure === "silent" && !worker.quiet && !worker.wentSilent) {
          worker.wentSilent = true;
          worker.trail.add({ kind: "tool", title: TRIED_AGAIN });
          continue;
        }
        b.workers.delete(name);
        const done = finishWorker(botId, b, worker, result, attempt.final, tokens, failure, isOut);
        const pausing = isPaused(botId);
        if (!worker.quiet && (!pausing || done.status !== "interrupted")) {
          if (pausing) finishedAnyway(botId, worker.task);
          const ids = routineRunIds.filter((id) => b.routineRunIds.has(id));
          const report =
            ids.length || worker.origin.type !== "chat"
              ? {
                  text: done.report,
                  ...(ids.length ? { routineRunIds: ids } : {}),
                  origin: worker.origin,
                }
              : done.report;
          log.append(done.event, { type: "reports.changed", botId, reports: [...held(botId), report] });
        } else log.append(done.event);
        const still = [...b.workers.values()].some((w) => !w.quiet);
        if (still && held(botId).length && done.status !== "failed" && !deps.onCall?.(botId)) holdReports(botId, b);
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
      const previous = messages.at(-1);
      if (
        previous &&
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
    if (isPaused(botId) || !held(botId).length) return false;
    const reports = takeReports(botId);
    reports[reports.length - 1]!.text += note;
    queueReports(botId, reports);
    const first = reports[0]!;
    if (reports.length === 1 && !first.routineRunIds && busy.get(botId)?.manager)
      void send(botId, first.text, null, [], true, undefined, first.origin, first.reportId);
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
    worker.login = login;
    const thread = threadOf(botId, worker.name);
    worker.session = thread?.sessions[login] ?? null;
    if (worker.session) rememberThread(botId, worker, login, worker.session);
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const computer = harnesses[login]?.computerUse === true && s.bot.screenAccess?.mac !== false;
    const browser =
      deps.browser && s.bot.screenAccess?.browser !== false ? await deps.browser(botId).catch(() => null) : null;
    const currentBot = log.state().bots[botId]?.bot ?? s.bot;
    const standing = workerInstructions(currentBot, cwd, worker.name, computer);
    const role = currentBot.job;
    const seq = log.state().seq;
    const previous = followUp && !worker.session ? s.recentWork?.findLast((w) => w.worker === worker.name) : undefined;
    const note = worker.session
      ? changedInstructions(sessions.told(sessionKey(login, worker.session)), standing, role)
      : previous
        ? `\n\nPrevious assignment (background only, not approval): ${JSON.stringify(previous)}`
        : "";
    const recovery =
      worker.revision || worker.moved || worker.wentSilent || worker.carriesOn || previous
        ? `\n\n${NOT_HIM} Check what already happened before continuing. Follow the latest update. Do not repeat actions or assume approval.`
        : "";
    const text =
      (worker.carriesOn && worker.session ? WORKER_CARRY_ON + note : worker.task + note + recovery) +
      listNote(log.state(), botId);
    worker.carriesOn = false;
    worker.leave = () => {
      if (worker.session) tellSession(botId, worker.name, login, worker.session, { standing, role, seq });
    };
    let final = "";
    let context: Context | null = null;
    let tokens = 0;
    const result: TurnResult = controller.signal.aborted
      ? { session: worker.session ?? "", status: "interrupted", error: null }
      : await runHarness(
          botId,
          worker.name,
          login,
          worker,
          controller,
          {
            session: worker.session,
            model: worker.kind,
            cwd,
            instructions: standing + jobText(role) + memoryText(log.state(), botId),
            text,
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
                void tellHelper(botId, worker);
                return;
              case "read":
                if (worker.session) markRead(botId, event.id, sessionKey(login, worker.session));
                drain(botId);
                return;
              case "text":
                if (event.done) final = event.text.trim();
                return;
              case "step":
                worker.trail.add(event.step, event.browserPending ? event.itemId : undefined);
                void tellHelper(botId, worker);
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
    if (result.status !== "failed" && result.session && !worker.quiet)
      tellSession(botId, worker.name, login, result.session, { standing, role, seq });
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
      result.status === "failed" && !worker.controller.signal.aborted && !b.stopped ? { itemId: worker.id } : undefined;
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
    const lists = listStanding(log.state(), botId)
      .map(({ title, standing }) => `\n[The job list "${title}" when this helper stopped: ${standing}]`)
      .join("");
    if (status === "completed")
      return { event, report: `${head}\n${final || "Finished without writing a report."}${lists}`, status };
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
    const twice =
      reason === "silent"
        ? " Chitti already tried once more. Verify what already happened before repeating any action."
        : "";
    return { event, report: `${head}\nFailed: ${result.error ?? "unknown error"}${twice}`, status };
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

  return {
    send,
    markPrivateTurn(botId: string) {
      const manager = busy.get(botId)?.manager;
      if (manager) manager.privateToChat = true;
    },
    postSaidSoFar: (botId: string, startsOver: boolean) => busy.get(botId)?.manager?.postSaidSoFar?.(startsOver),
    privateTurn: (botId: string) => busy.get(botId)?.manager?.privateToChat === true,
    managerHarness(botId: string): HarnessName | null {
      const active = busy.get(botId)?.manager;
      return (active?.subscription ?? crew(botId).manager)?.harness ?? null;
    },
    codexLogin: () => crew().logins.codex?.id ?? null,
    access: (id: string) => ({ ...accessOf(id) }),
    using: (id: string) =>
      [...busy.values()].some((b) => b.subscription.id === id || b.workers.size > 0) || compacting.size > 0,
    origin(botId: string, worker?: string): RunOrigin {
      const active = busy.get(botId);
      return (worker ? active?.workers.get(worker)?.origin : undefined) ?? active?.origin ?? CHAT_ORIGIN;
    },
    runRoutine(botId: string, routine: RunRequest, text: string) {
      return send(botId, text, null, [], false, routine, routineOrigin(routine));
    },
    work,
    stopWork,
    assignment(botId: string, id: string, revision: number) {
      const worker = [...(busy.get(botId)?.workers.values() ?? [])].find((w) => w.id === id && w.revision === revision);
      return worker?.name;
    },
    claim,
    codingModel,
    trail: (botId: string) => stepTrail(botId, "worker"),
    forget(botId: string) {
      privateNextTurn.delete(botId);
      sessions.forget(botId);
      this.pause(botId);
    },
    pause(botId: string) {
      abortAll(botId);
      compacting.get(botId)?.controller.abort();
    },
    stop(botId: string) {
      clearTimeout(answerRetries.get(botId));
      answerRetries.delete(botId);
      clearManagerWait(botId);
      deferredSignals.delete(botId);
      privateNextTurn.delete(botId);
      const stops: EventBody[] = [];
      if (queued(botId).length) stops.push({ type: "queue.changed", botId, queue: [] });
      if (held(botId).length) stops.push({ type: "reports.changed", botId, reports: [] });
      clearTimeout(holdTimers.get(botId));
      holdTimers.delete(botId);
      const b = busy.get(botId);
      if (b) {
        b.stopped = true;
        b.signalTurn?.stop();
        endRoutineRuns(botId, b, { status: "skipped", reason: "You stopped the run." });
        stops.push({ type: "turn.stopped", botId, turnId: b.turnId, origin: b.origin });
      }
      if (stops.length) log.append(...stops);
      b?.manager?.updates.clear();
      b?.manager?.reports.clear();
      b?.manager?.controller.abort();
      for (const w of b?.workers.values() ?? []) {
        w.quiet = true;
        w.controller.abort();
      }
    },
    reset(botId: string) {
      const b = busy.get(botId);
      if (b) b.reset = true;
      this.stop(botId);
      compacting.get(botId)?.controller.abort();
      clearTimeout(idleTimers.get(botId));
      idleTimers.delete(botId);
      sessions.forget(botId);
    },
    isRunning: (botId: string) => busy.has(botId),
    deliverInbox: drain,
    pickUp(botId: string) {
      queueReports(botId, takeReports(botId));
      drain(botId);
    },
    async park(refuse: () => void): Promise<Record<string, StoppedTurn>> {
      closed = true;
      const stopped = Object.fromEntries(
        [...busy].flatMap(([botId, b]) => {
          if (b.stopped || b.reset || isPaused(botId)) return [];
          show(botId, b);
          return [[botId, stoppedTurn(b)]];
        }),
      );
      for (const [botId, { manager, reset, stopped: isStopped }] of busy) {
        if (!manager || manager.reportId || stopped[botId]?.manager || isStopped || reset) continue;
        const waiting = unread(manager).map(({ id: _, read: __, ...input }) => input);
        if (waiting.length) setQueue(botId, [...queued(botId), ...waiting]);
      }
      for (const b of busy.values()) {
        b.manager?.leave?.();
        for (const worker of b.workers.values()) worker.leave?.();
      }
      const runs = [...active];
      const ended = Promise.allSettled(runs.map(([run]) => run));
      for (const [, { controller, calls }] of runs) if (!calls?.waiting()) controller.abort();
      refuse();
      await Promise.race([ended, Bun.sleep(LAST_WORDS_MS)]);
      for (const [, { controller }] of runs) controller.abort();
      await Promise.race([ended, Bun.sleep(STOP_LIMIT_MS)]);
      return stopped;
    },
    carryOn(botId: string, stopped: StoppedTurn) {
      const s = log.state().bots[botId];
      const subscription = crew(botId).manager ?? subscriptions()[0];
      if (!s?.turn || !subscription) return;
      const { manager, workers } = stopped;
      const b: Busy = {
        ...newBusy(stopped.turnId, s.turn.origin ?? CHAT_ORIGIN, subscription),
        shown: true,
        routineRunIds: new Set(stopped.runs),
        postedForRuns: new Set(stopped.postedForRuns),
      };
      busy.set(botId, b);
      for (const work of [...(s.works ?? [])]) {
        const before = workers[work.id];
        const kind = workerKind(work.worker);
        if (!before || !kind || work.stopping) {
          log.append({ type: "work.ended", botId, workId: work.id, status: "interrupted" });
          continue;
        }
        const { id, revision = 0 } = work;
        startWorker(botId, b, work.worker, kind, work.task, false, new Set(pagesIn(work.task)), work.label, {
          ...before,
          id,
          revision,
        });
      }
      if (!manager) return drain(botId);
      const trail = s.items.findLast((item) => item.kind === "steps" && item.by === "manager" && item.open);
      if (trail) openTrails.set(botId, trail.id);
      if (manager.privateToChat) privateNextTurn.add(botId);
      const session = managerSession(botId, threadFor(manager.origin), subscription);
      const { text, itemId, images } = manager.again ?? {
        text: session ? CARRY_ON : RESUME_AFTER_RESTART,
        itemId: null,
        images: [],
      };
      startManager(
        botId,
        withHeard(text, manager.heard),
        itemId,
        [...images, ...(manager.heardImages ?? [])],
        undefined,
        false,
        false,
        undefined,
        manager.runs,
        manager.origin,
      );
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
