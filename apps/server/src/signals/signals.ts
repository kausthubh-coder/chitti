import { randomUUID } from "node:crypto";
import { phoneFor } from "@chitti/core/phone.logic";
import type { EventBody, PendingSignal, PhoneNotification, RoutineRun, RunOrigin, Signal } from "@chitti/core/protocol";
import {
  alreadySeen,
  nextSignalTurn,
  phoneSignal,
  routeSignal,
  signalRoutines,
  signalTurnText,
  stillWanted,
  storedSignal,
} from "@chitti/core/signals.logic";
import type { SignalTurn } from "../bots/runner.ts";
import type { EventLog } from "../events/eventLog.ts";

export const CHITTI_PACKAGE = "dev.kausthubh.chitti";

export type SignalsDeps = {
  log: EventLog;
  wake: (botId: string, turn: SignalTurn) => void;
  now?: () => number;
  batchMs?: number;
};

export type Signals = ReturnType<typeof createSignals>;

export type Received = "matched" | "duplicate" | "dropped";

export function createSignals(deps: SignalsDeps) {
  const { log } = deps;
  const now = deps.now ?? Date.now;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();

  function plan(botId: string) {
    clearTimeout(timers.get(botId));
    timers.delete(botId);
    const at = nextSignalTurn(log.state().bots[botId]?.signals, now(), deps.batchMs);
    if (at === null) return;
    timers.set(
      botId,
      setTimeout(
        () => {
          timers.delete(botId);
          deliver(botId);
        },
        Math.max(0, at - now()),
      ),
    );
  }

  function deliver(botId: string) {
    const state = log.state();
    const s = state.bots[botId];
    const signals = s?.signals;
    const at = nextSignalTurn(signals, now(), deps.batchMs);
    if (!s || !signals || at === null || s.turn || s.bot.paused) return;
    if (at > now()) return plan(botId);
    deps.wake(botId, turnFor(botId));
  }

  function turnFor(botId: string): SignalTurn {
    let taken: {
      entries: PendingSignal[];
      capped: number;
      routineIds: string[];
      triggers: Record<string, string>;
    } | null = null;
    const runs = new Map<string, { id: string; causes: RoutineRun["causes"] }>();
    let finished = false;
    let origin: RunOrigin | null = null;
    return {
      text(retrying) {
        const state = log.state();
        const s = state.bots[botId];
        if (finished || !s || s.bot.paused || s.turn?.stopped || (!retrying && s.turn)) return null;
        const signals = s.signals;
        if (!signals?.pending.length) return null;
        const first = signals.pending[0]!.signal;
        const routineIds = signalRoutines(state.routines, signals.pending);
        origin ??= {
          type: "signal",
          kind:
            first.source === "phone.notification"
              ? "phone"
              : first.source === "webhook" && first.github
                ? "github"
                : first.source,
          signalId: first.id,
          ...(first.source === "gmail" ? { from: first.from } : {}),
          ...(routineIds[0] ? { routineId: routineIds[0] } : {}),
        };
        taken = {
          entries: signals.pending,
          capped: signals.capped,
          routineIds,
          triggers: Object.fromEntries(routineIds.map((id) => [id, JSON.stringify(state.routines[id]!.schedule)])),
        };
        const events: EventBody[] = [
          {
            type: "signals.ran",
            botId,
            signalIds: signals.pending.map((p) => p.signal.id),
            routineIds,
            capped: signals.capped,
          },
        ];
        for (const routineId of routineIds) {
          const routine = state.routines[routineId]!;
          const causes = signals.pending.flatMap(({ signal, routineIds }) =>
            routineIds.includes(routineId)
              ? [
                  {
                    type:
                      signal.source === "gmail"
                        ? "email"
                        : signal.source === "phone.notification"
                          ? "phone"
                          : "webhook",
                    sourceId: signal.id,
                  } as const,
                ]
              : [],
          );
          const prior = runs.get(routineId);
          if (prior) {
            const added = causes.filter(
              (cause) => !prior.causes.some((existing) => existing.sourceId === cause.sourceId),
            );
            if (added.length) {
              prior.causes.push(...added);
              events.push({ type: "routine.run.causes", id: prior.id, causes: added });
            }
          } else {
            const id = randomUUID();
            runs.set(routineId, { id, causes });
            events.push({ type: "routine.run.started", id, routineId, botId, title: routine.title, causes });
          }
        }
        for (const [routineId, run] of runs)
          if (!routineIds.includes(routineId)) {
            runs.delete(routineId);
            events.push({
              type: "routine.run.ended",
              id: run.id,
              botId,
              status: "skipped",
              reason: "The signal was no longer available when the bot retried.",
            });
          }
        log.append(...events);
        return signalTurnText(state.routines, signals.pending, signals.capped);
      },
      origin: () => origin,
      label() {
        const titles = (taken?.routineIds ?? []).flatMap((id) => {
          const r = log.state().routines[id];
          return r ? [r.title] : [];
        });
        return titles[0] ? { routine: titles[0], ...(titles.length > 1 ? { routines: titles } : {}) } : null;
      },
      runIds: () => [...runs.values()].map((run) => run.id),
      putBack(retrying, includeWebhooks) {
        if (!taken) return;
        const entries = stillWanted(log.state(), botId, taken.entries, taken.triggers).filter(
          ({ signal }) => includeWebhooks || signal.source !== "webhook",
        );
        if (entries.length || retrying)
          log.append({
            type: "signals.returned",
            botId,
            pending: entries,
            capped: entries.length ? taken.capped : 0,
            retrying,
          });
        taken = null;
      },
      stop() {
        const pending = log.state().bots[botId]?.signals?.pending ?? [];
        const started = new Set(
          [...runs.values()].flatMap((run) => run.causes.filter((c) => c.type === "webhook").map((c) => c.sourceId)),
        );
        const signalIds = pending.filter(({ signal }) => started.has(signal.id)).map(({ signal }) => signal.id);
        if (signalIds.length) log.append({ type: "signals.discarded", botId, signalIds });
      },
      done() {
        finished = true;
        taken = null;
      },
    };
  }

  function receive(signal: Signal, receipt?: Extract<EventBody, { type: "webhook.received" }>): Received {
    const state = log.state();
    if (alreadySeen(state, signal)) return "duplicate";
    const hits = routeSignal(state, signal);
    if (!hits.length) {
      if (receipt) log.append(receipt);
      return "dropped";
    }
    log.append(...(receipt ? [receipt] : []), { type: "signal.matched", signal: storedSignal(signal), hits });
    for (const hit of hits) plan(hit.botId);
    return "matched";
  }

  const unsubscribe = log.subscribe((event) => {
    if (
      event.type === "turn.ended" ||
      event.type === "signals.returned" ||
      (event.type === "bot.updated" && event.patch.paused === false)
    )
      plan(event.botId);
  });
  for (const botId of Object.keys(log.state().bots)) plan(botId);

  return {
    receive,
    fromPhone(deviceId: string, notifications: readonly PhoneNotification[]): Received[] | null {
      if (phoneFor(log.state(), "notifications")?.id !== deviceId) return null;
      return notifications.map((n) =>
        n.package.startsWith(CHITTI_PACKAGE) ? "dropped" : receive(phoneSignal(deviceId, n)),
      );
    },
    close() {
      unsubscribe();
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    },
  };
}
