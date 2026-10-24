import { APPS, DESKTOP, type HarnessName, type Live, type Step } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import type { BrowserServer, Harness, Limits, ToolServer, TurnResult } from "../harness/harness.ts";
import type { Leases } from "../leases/leases.ts";
import { factsFor, memoryBlock } from "../memory/memory.logic.ts";
import { route } from "../router/router.logic.ts";
import { ensureBotFolder } from "./folders.ts";
import { botInstructions, handoff } from "./instructions.logic.ts";
import { shouldRotate } from "./session.logic.ts";

export type RunnerDeps = {
  log: EventLog;
  leases: Leases;
  harnesses: Partial<Record<HarnessName, Harness>>;
  tools: (botId: string) => ToolServer;
  browser?: (cwd: string) => Promise<BrowserServer | null>;
  home: string;
  sharedSkills: string | null;
  newId: () => string;
  live: (live: Live | { botId: string; itemId: string; text: null }) => void;
  report?: (line: string) => void;
  onLimits?: (limits: Limits) => void;
};

type Running = { turnId: string; harness: HarnessName; session: string | null; controller: AbortController };

const LIMIT_ERROR = /usage limit|rate limit|quota|429|too many requests|credits/i;

export type Runner = ReturnType<typeof createRunner>;

export function createRunner(deps: RunnerDeps) {
  const { log, harnesses } = deps;
  const running = new Map<string, Running>();
  const queues = new Map<string, { text: string; itemId: string | null }[]>();
  const limits: Partial<Record<HarnessName, Limits | null>> = {};
  const available = Object.keys(harnesses) as HarnessName[];

  async function send(botId: string, text: string, itemId: string | null = null) {
    const current = running.get(botId);
    if (current) {
      const stopping = current.controller.signal.aborted;
      const steered =
        !stopping && current.session ? await harnesses[current.harness]!.steer(current.session, text) : false;
      if (!steered) queues.set(botId, [...(queues.get(botId) ?? []), { text, itemId }]);
      return;
    }
    start(botId, text, itemId);
  }

  function start(botId: string, text: string, itemId: string | null) {
    paused.delete(botId);
    runTurn(botId, text, itemId, null)
      .catch((error) => deps.report?.(`turn for ${botId} crashed: ${error instanceof Error ? error.stack : error}`))
      .finally(() => {
        const queue = queues.get(botId);
        const next = queue?.shift();
        if (!queue?.length) queues.delete(botId);
        if (next) start(botId, next.text, next.itemId);
      });
  }

  async function runTurn(
    botId: string,
    text: string,
    itemId: string | null,
    forced: HarnessName | null,
  ): Promise<void> {
    const s = log.state().bots[botId];
    if (!s) return;
    const harness = forced ?? route({ text, current: s.harness, prefers: s.bot.prefers, limits, available }).harness;
    const switching = s.harness !== harness;
    const previous = s.sessions[harness];
    const session = switching || shouldRotate(previous, Date.now()) ? null : (previous?.session ?? null);
    const cwd = ensureBotFolder(deps.home, s.bot, deps.sharedSkills);
    const earlier = s.items.filter((i) => i.id !== itemId);
    const instructions =
      botInstructions(s.bot, cwd) + memoryBlock(factsFor(log.state(), botId)) + (session ? "" : handoff(earlier));
    let context: { usedTokens: number; windowTokens: number | null } | null = null;
    let turnTokens = 0;

    const turnId = deps.newId();
    const controller = new AbortController();
    const turn: Running = { turnId, harness, session, controller };
    running.set(botId, turn);
    log.append({ type: "turn.started", botId, turnId, harness });

    let stepsItem: { id: string; steps: Step[] } | null = null;
    const opened: { id: string; steps: Step[] }[] = [];
    const liveIds = new Map<string, string>();
    const itemFor = (raw: string) => {
      let id = liveIds.get(raw);
      if (!id) {
        id = deps.newId();
        liveIds.set(raw, id);
      }
      return id;
    };

    const browser = deps.browser ? await deps.browser(cwd).catch(() => null) : null;
    const result: TurnResult = await harnesses[harness]!.run(
      { session, cwd, instructions, text, tools: deps.tools(botId), browser, signal: controller.signal },
      (event) => {
        switch (event.type) {
          case "session": {
            turn.session = event.session;
            const reason =
              Object.keys(log.state().bots[botId]?.sessions ?? {}).length === 0
                ? "first"
                : switching
                  ? "switch"
                  : "rotate";
            log.append({ type: "session.started", botId, harness, session: event.session, reason });
            return;
          }
          case "text": {
            const id = itemFor(event.itemId);
            if (!event.done) {
              deps.live({ botId, itemId: id, text: event.text });
              return;
            }
            stepsItem = null;
            log.append({
              type: "item.added",
              item: { kind: "bot", id, botId, at: Date.now(), text: event.text.trim(), harness },
            });
            deps.live({ botId, itemId: id, text: null });
            return;
          }
          case "step": {
            if (event.step.kind === "browse") {
              const resource = event.step.title === "Used the Mac" ? APPS : `tab:${botId}`;
              const grant = deps.leases.acquire(resource, botId);
              if (!grant.ok) {
                waitForMac(botId, grant.heldBy, resource);
                controller.abort();
              }
            }
            if (stepsItem) {
              stepsItem.steps.push(event.step);
              log.append({
                type: "steps.updated",
                botId,
                itemId: stepsItem.id,
                steps: [...stepsItem.steps],
                open: true,
              });
            } else {
              stepsItem = { id: deps.newId(), steps: [event.step] };
              opened.push(stepsItem);
              log.append({
                type: "item.added",
                item: {
                  kind: "steps",
                  id: stepsItem.id,
                  botId,
                  at: Date.now(),
                  steps: [...stepsItem.steps],
                  open: true,
                },
              });
            }
            return;
          }
          case "limits":
            limits[event.limits.harness] = event.limits;
            deps.onLimits?.(event.limits);
            return;
          case "context":
            context = { usedTokens: event.usedTokens, windowTokens: event.windowTokens };
            turnTokens += event.usedTokens;
            return;
        }
      },
    ).catch((error: unknown) => ({
      session: turn.session ?? "",
      status: controller.signal.aborted ? ("interrupted" as const) : ("failed" as const),
      error: error instanceof Error ? error.message : String(error),
    }));

    running.delete(botId);
    if (!paused.has(botId)) deps.leases.releaseAll(botId);
    for (const [, id] of liveIds) deps.live({ botId, itemId: id, text: null });
    for (const done of opened)
      log.append({ type: "steps.updated", botId, itemId: done.id, steps: done.steps, open: false });
    const usage = context as { usedTokens: number; windowTokens: number | null } | null;
    if (usage && log.state().bots[botId]?.sessions[harness])
      log.append({ type: "session.usage", botId, harness, ...usage });
    log.append({ type: "turn.ended", botId, turnId, status: result.status, tokens: turnTokens });

    if (result.status !== "failed") return;
    const other: HarnessName = harness === "codex" ? "claude" : "codex";
    if (!forced && result.error && LIMIT_ERROR.test(result.error) && harnesses[other]) {
      limits[harness] = { harness, windows: [], blocked: true, at: Date.now() };
      return runTurn(botId, text, itemId, other);
    }
    log.append({
      type: "item.added",
      item: {
        kind: "error",
        id: deps.newId(),
        botId,
        at: Date.now(),
        text: `${harness === "codex" ? "Codex" : "Claude"} stopped: ${result.error ?? "unknown error"}`,
      },
    });
  }

  const paused = new Set<string>();

  function waitForMac(botId: string, holder: string, resource: string) {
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
              holder === "you"
                ? "Paused while you have the Mac"
                : `Waiting for ${holder} to finish with the Mac's apps`,
          },
        ],
        open: false,
      },
    });
    const blocker = holder === "you" ? DESKTOP : resource;
    deps.leases.whenFree(blocker, () => resume(botId, holder === "you"));
  }

  function resume(botId: string, afterHuman: boolean) {
    setTimeout(() => {
      if (!paused.delete(botId)) return;
      if (queues.has(botId)) return;
      send(
        botId,
        afterHuman
          ? "Kausthubh had the Mac for a while and has given it back. Look at the screen again before you act, then continue where you left off."
          : "The Mac's apps are free now. Continue where you left off.",
      );
    }, 0);
  }

  return {
    send,
    pauseForHuman(botId: string) {
      if (!running.has(botId)) return;
      waitForMac(botId, "you", DESKTOP);
      deps.leases.releaseAll(botId);
      running.get(botId)?.controller.abort();
    },
    isPaused: (botId: string) => paused.has(botId),
    stop(botId: string) {
      queues.delete(botId);
      running.get(botId)?.controller.abort();
    },
    isRunning: (botId: string) => running.has(botId),
    limits: () => ({ ...limits }),
    async refreshLimits() {
      for (const name of available) {
        const fresh = await harnesses[name]!.limits().catch(() => null);
        if (fresh) {
          limits[name] = fresh;
          deps.onLimits?.(fresh);
        }
      }
      return { ...limits };
    },
  };
}
