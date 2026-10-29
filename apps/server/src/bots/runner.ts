import { APPS, DESKTOP, type HarnessName, type Live, type Step } from "@chitti/core/protocol";
import type { VoiceThread } from "../calls/voice.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { Harness, Limits, ToolServer, TurnResult } from "../harness/harness.ts";
import type { Leases } from "../leases/leases.ts";
import { memoryBlock } from "../memory/memory.logic.ts";
import type { ToolRole } from "../tools/gateway.ts";
import { ensureBotFolder } from "./folders.ts";
import { handoff, managerInstructions, soloTurn, WORKER_TAG, workerInstructions } from "./instructions.logic.ts";
import {
  atLimit,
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
};

type Trail = { add: (step: Step) => void; split: () => void; close: () => void };

type Manager = { harness: HarnessName; session: string | null; controller: AbortController };

type Worker = {
  id: string;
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
  worker: Worker | null;
};

type Context = { usedTokens: number; windowTokens: number | null };

const NAMES: Record<HarnessName, string> = { claude: "Opus", codex: "Sol" };

const clip = (text: string, max = 70) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

export type Runner = ReturnType<typeof createRunner>;

export function createRunner(deps: RunnerDeps) {
  const { log, harnesses } = deps;
  const busy = new Map<string, Busy>();
  const queues = new Map<string, { text: string; itemId: string | null; images: string[] }[]>();
  const limits: LimitsByHarness = {};
  const available = Object.keys(harnesses) as HarnessName[];
  const paused = new Set<string>();
  const interruptedWork = new Map<string, string>();
  const seen = new Map<string, Seen>();
  const idleTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const compacting = new Map<string, { controller: AbortController; done: Promise<void> }>();

  function queue(botId: string, text: string, itemId: string | null, images: string[]) {
    queues.set(botId, [...(queues.get(botId) ?? []), { text, itemId, images }]);
  }

  async function send(botId: string, text: string, itemId: string | null = null, images: string[] = []) {
    const compaction = compacting.get(botId);
    if (compaction) {
      compaction.controller.abort();
      await compaction.done;
    }
    if (paused.has(botId)) {
      queue(botId, text, itemId, images);
      return;
    }
    const manager = busy.get(botId)?.manager;
    if (manager) {
      const steered =
        !manager.controller.signal.aborted && manager.session
          ? await harnesses[manager.harness]!.steer(manager.session, text, images)
          : false;
      if (!steered) {
        queue(botId, text, itemId, images);
        drain(botId);
      }
      return;
    }
    startManager(botId, text, itemId, images);
  }

  function drain(botId: string) {
    const b = busy.get(botId);
    if (b?.manager) return;
    const queued = queues.get(botId) ?? [];
    const waitForWorker = Boolean(b?.worker) && pickManager(limits, available, Date.now()) === "codex";
    const next = waitForWorker || paused.has(botId) ? undefined : queued.shift();
    if (!queued.length) queues.delete(botId);
    if (next) startManager(botId, next.text, next.itemId, next.images);
    else settle(botId);
  }

  function startManager(botId: string, text: string, itemId: string | null, images: string[]) {
    paused.delete(botId);
    runManager(botId, text, itemId, images, null, false)
      .catch((error) => deps.report?.(`turn for ${botId} crashed: ${error instanceof Error ? error.stack : error}`))
      .finally(() => drain(botId));
  }

  function enter(botId: string, harness: HarnessName): Busy {
    const current = busy.get(botId);
    if (current) {
      if (current.harness !== harness) {
        current.harness = harness;
        log.append({ type: "turn.started", botId, turnId: current.turnId, harness });
      }
      return current;
    }
    const fresh: Busy = {
      turnId: deps.newId(),
      harness,
      status: "completed",
      tokens: 0,
      manager: null,
      worker: null,
    };
    busy.set(botId, fresh);
    log.append({ type: "turn.started", botId, turnId: fresh.turnId, harness });
    return fresh;
  }

  function settle(botId: string) {
    const b = busy.get(botId);
    if (!b || b.manager || b.worker || (queues.get(botId)?.length && !paused.has(botId))) return;
    busy.delete(botId);
    if (!paused.has(botId)) deps.leases.releaseAll(botId);
    log.append({ type: "turn.ended", botId, turnId: b.turnId, status: b.status, tokens: b.tokens });
  }

  function stepTrail(botId: string, by: "manager" | "worker"): Trail {
    let current: { id: string; steps: Step[] } | null = null;
    const opened: { id: string; steps: Step[] }[] = [];
    return {
      add(step) {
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
    if (b?.worker) {
      interruptedWork.set(botId, b.worker.task);
      b.worker.controller.abort();
    }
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
    text: string,
    itemId: string | null,
    images: string[],
    forced: HarnessName | null,
    fresh: boolean,
  ): Promise<void> {
    const s = log.state().bots[botId];
    if (!s) return;
    const harness = forced ?? pickManager(limits, available, Date.now());
    if (harness === "codex" && busy.get(botId)?.worker) {
      queue(botId, text, itemId, images);
      return;
    }
    const previous = s.sessions[harness];
    const session = fresh ? null : (previous?.session ?? null);
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const earlier = s.items.filter((i) => i.id !== itemId);
    const role = harness === "claude" ? managerInstructions(s.bot, cwd) : workerInstructions(s.bot, cwd);
    const instructions = role + memoryBlock(log.state(), botId) + (session ? "" : handoff(earlier));
    const now = seenNow(log.state(), botId);
    const note = session ? catchUp(log.state(), botId, seen.get(session)) : "";

    const b = enter(botId, harness);
    const manager: Manager = { harness, session, controller: new AbortController() };
    b.manager = manager;
    const trail = stepTrail(botId, "manager");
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

    const doesWork = harness === "codex" || !workerReady(limits, available, Date.now());
    const browser = deps.browser && doesWork ? await deps.browser(botId).catch(() => null) : null;
    const result: TurnResult = await harnesses[harness]!.run(
      {
        session,
        cwd,
        instructions,
        text: (harness === "claude" ? text : soloTurn(text)) + note,
        images,
        tools: deps.tools(botId, harness === "claude" ? "manager" : "worker"),
        browser,
        signal: manager.controller.signal,
      },
      (event) => {
        switch (event.type) {
          case "session": {
            manager.session = event.session;
            const reason = sessionReason(log.state().bots[botId]?.sessions[harness]);
            log.append({ type: "session.started", botId, harness, session: event.session, reason });
            return;
          }
          case "text": {
            const id = itemFor(event.itemId);
            if (!event.done) {
              deps.live({ botId, itemId: id, text: event.text });
              return;
            }
            trail.split();
            log.append({
              type: "item.added",
              item: { kind: "bot", id, botId, at: Date.now(), text: event.text.trim(), harness },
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

    b.manager = null;
    b.status = result.status;
    if (result.status !== "failed" && result.session) seen.set(result.session, now);
    if (harness === "claude" && result.status !== "failed") compactWhenIdle(botId);
    for (const [, id] of liveIds) deps.live({ botId, itemId: id, text: null });
    trail.close();
    const usage = context as Context | null;
    if (usage && log.state().bots[botId]?.sessions[harness])
      log.append({ type: "session.usage", botId, harness, ...usage });

    if (result.status !== "failed") return;
    if (result.error && LIMIT_ERROR.test(result.error)) {
      markLimited(harness);
      if (!forced && harness === "claude" && workerReady(limits, available, Date.now()))
        return runManager(botId, text, itemId, images, "codex", false);
    }
    if (!fresh && session && lostSession(result.error)) {
      deps.report?.(`${botId}: ${NAMES[harness]} session ${session} is gone (${result.error}); starting a new one`);
      return runManager(botId, text, itemId, images, harness, true);
    }
    log.append({
      type: "item.added",
      item: {
        kind: "error",
        id: deps.newId(),
        botId,
        at: Date.now(),
        text: `${NAMES[harness]} stopped: ${result.error ?? "unknown error"}`,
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

  async function work(botId: string, task: string): Promise<string> {
    const codex = harnesses.codex;
    if (!codex) return "Sol isn't set up on this Mac. Do this yourself with chitti_chrome and your other tools.";
    const now = Date.now();
    if (!workerReady(limits, available, now)) {
      const until = limitEndsAt(limits.codex, now);
      const when = until
        ? ` until ${new Date(until).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}`
        : "";
      return `Sol is at its usage limit${when}. Do this yourself with chitti_chrome and your other tools.`;
    }
    const b = busy.get(botId) ?? enter(botId, "claude");
    if (b.worker) {
      const running = b.worker;
      const steered = running.session
        ? await codex.steer(running.session, `Update from the manager: ${task}`, [])
        : false;
      if (!steered)
        return "Sol is wrapping up its current task and couldn't take an update. Send it again after its report arrives.";
      running.trail.add({ kind: "think", title: `Passed on: ${clip(task)}` });
      return "Passed to Sol while it works. Its report still comes to you when it's done.";
    }
    startWorker(botId, b, task);
    return `Sol is on it. Its report comes back to you as a message starting with ${WORKER_TAG}. If the wait will be noticeable, tell Kausthubh it's underway in a few words; then end your turn without waiting.`;
  }

  function startWorker(botId: string, b: Busy, task: string) {
    const worker: Worker = {
      id: deps.newId(),
      task,
      session: log.state().bots[botId]?.sessions.codex?.session ?? null,
      controller: new AbortController(),
      trail: stepTrail(botId, "worker"),
      quiet: false,
    };
    b.worker = worker;
    interruptedWork.delete(botId);
    worker.trail.add({ kind: "tool", title: `Asked Sol: ${clip(task, 44)}` });
    log.append({ type: "work.started", botId, workId: worker.id, task });
    runWorker(botId, b, worker)
      .catch((error) => {
        deps.report?.(`Sol for ${botId} crashed: ${error instanceof Error ? error.stack : error}`);
        return `${WORKER_TAG} Failed: ${error instanceof Error ? error.message : String(error)}`;
      })
      .then((report) => {
        b.worker = null;
        if (report && !worker.quiet && !paused.has(botId)) send(botId, report);
        else drain(botId);
      });
  }

  async function runWorker(botId: string, b: Busy, worker: Worker): Promise<string | null> {
    const s = log.state().bots[botId];
    if (!s) return null;
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const instructions = workerInstructions(s.bot, cwd) + memoryBlock(log.state(), botId);
    const now = seenNow(log.state(), botId);
    const note = worker.session ? catchUp(log.state(), botId, seen.get(worker.session)) : "";
    const browser = deps.browser ? await deps.browser(botId).catch(() => null) : null;
    let final = "";
    let context: Context | null = null;
    let tokens = 0;
    const result: TurnResult = await harnesses
      .codex!.run(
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
            case "session": {
              worker.session = event.session;
              const reason = sessionReason(log.state().bots[botId]?.sessions.codex);
              log.append({ type: "session.started", botId, harness: "codex", session: event.session, reason });
              return;
            }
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
      )
      .catch((error: unknown) => ({
        session: worker.session ?? "",
        status: worker.controller.signal.aborted ? ("interrupted" as const) : ("failed" as const),
        error: error instanceof Error ? error.message : String(error),
      }));

    worker.trail.close();
    if (result.status !== "failed" && result.session) seen.set(result.session, now);
    const usage = context as Context | null;
    if (usage && log.state().bots[botId]?.sessions.codex)
      log.append({ type: "session.usage", botId, harness: "codex", ...usage });
    b.tokens += tokens;
    log.append({ type: "work.ended", botId, workId: worker.id, status: result.status, tokens });

    const head = `${WORKER_TAG} On "${clip(worker.task, 160)}":`;
    if (result.status === "completed") return `${head}\n${final || "Finished without writing a report."}`;
    if (result.status === "interrupted") return `${head}\nStopped before finishing.`;
    if (result.error && LIMIT_ERROR.test(result.error)) {
      markLimited("codex");
      return `${head}\nHit its usage limit before finishing (${result.error}). Do the rest yourself with chitti_chrome and your other tools.`;
    }
    return `${head}\nFailed: ${result.error ?? "unknown error"}`;
  }

  function stopWork(botId: string): string {
    const worker = busy.get(botId)?.worker;
    if (!worker) return "Sol isn't working on anything.";
    worker.quiet = true;
    worker.controller.abort();
    return "Stopped Sol.";
  }

  function waitForMac(botId: string, holder: string, resource: string, wake = true) {
    if (paused.has(botId)) return;
    paused.add(botId);
    log.append({
      type: "item.added",
      item: {
        kind: "steps",
        id: deps.newId(),
        botId,
        at: Date.now(),
        steps: [
          {
            kind: "you",
            title:
              holder !== "you"
                ? `Waiting for ${holder} to finish with the Mac's apps`
                : resource === APPS || resource === DESKTOP
                  ? "Paused while you have the Mac"
                  : "Paused while you have its browser",
          },
        ],
        open: false,
      },
    });
    const mac = resource === APPS || resource === DESKTOP;
    const blocker = holder === "you" && mac ? DESKTOP : resource;
    deps.leases.whenFree(blocker, () => resume(botId, holder === "you", mac, wake));
  }

  function resume(botId: string, afterHuman: boolean, mac: boolean, wake: boolean) {
    setTimeout(() => {
      if (!paused.delete(botId)) return;
      if (queues.get(botId)?.length) {
        drain(botId);
        return;
      }
      if (!wake) return;
      const task = interruptedWork.get(botId);
      interruptedWork.delete(botId);
      const sol = task
        ? ` Sol was stopped in the middle of "${clip(task, 200)}"; hand it back with work if it still needs doing.`
        : "";
      send(
        botId,
        (!afterHuman
          ? "The Mac's apps are free now. Continue where you left off."
          : mac
            ? "Kausthubh had the Mac for a while and has given it back. Look at the screen again before you act, then continue where you left off."
            : "Kausthubh had your browser for a while and has given it back. Look at the page again before you act, then continue where you left off.") +
          sol,
      );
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
    work,
    stopWork,
    workerThread,
    trail: (botId: string) => stepTrail(botId, "worker"),
    pauseForHuman(botId: string, resource = DESKTOP) {
      waitForMac(botId, "you", resource, busy.has(botId));
      deps.leases.releaseAll(botId);
      abortAll(botId);
    },
    isPaused: (botId: string) => paused.has(botId),
    stop(botId: string) {
      queues.delete(botId);
      const b = busy.get(botId);
      b?.manager?.controller.abort();
      if (b?.worker) {
        b.worker.quiet = true;
        b.worker.controller.abort();
      }
    },
    isRunning: (botId: string) => busy.has(botId),
    async close() {
      for (const timer of idleTimers.values()) clearTimeout(timer);
      idleTimers.clear();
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
