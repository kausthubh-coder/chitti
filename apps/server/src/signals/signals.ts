import { phoneFor } from "@chitti/core/phone.logic";
import type { PendingSignal, PhoneNotification, Signal } from "@chitti/core/protocol";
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
    if (!s || !signals || at === null || s.turn || s.paused || s.bot.paused) return;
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
    let finished = false;
    return {
      text(retrying) {
        const state = log.state();
        const s = state.bots[botId];
        if (finished || !s || s.paused || s.bot.paused || s.turn?.stopped || (!retrying && s.turn)) return null;
        const signals = s.signals;
        if (!signals?.pending.length) return null;
        const routineIds = signalRoutines(state.routines, signals.pending);
        taken = {
          entries: signals.pending,
          capped: signals.capped,
          routineIds,
          triggers: Object.fromEntries(routineIds.map((id) => [id, JSON.stringify(state.routines[id]!.schedule)])),
        };
        log.append({
          type: "signals.ran",
          botId,
          signalIds: signals.pending.map((p) => p.signal.id),
          routineIds,
          capped: signals.capped,
        });
        return signalTurnText(state.routines, signals.pending, signals.capped);
      },
      label() {
        const titles = (taken?.routineIds ?? []).flatMap((id) => {
          const r = log.state().routines[id];
          return r ? [r.title] : [];
        });
        return titles[0] ? { routine: titles[0], ...(titles.length > 1 ? { routines: titles } : {}) } : null;
      },
      putBack(retrying) {
        if (!taken) return;
        const entries = stillWanted(log.state(), botId, taken.entries, taken.triggers);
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
      done() {
        finished = true;
        taken = null;
      },
    };
  }

  function receive(signal: Signal): Received {
    const state = log.state();
    if (alreadySeen(state, signal)) return "duplicate";
    const hits = routeSignal(state, signal);
    if (!hits.length) return "dropped";
    log.append({ type: "signal.matched", signal: storedSignal(signal), hits });
    for (const hit of hits) plan(hit.botId);
    return "matched";
  }

  const unsubscribe = log.subscribe((event) => {
    if (
      event.type === "turn.ended" ||
      event.type === "bot.resumed" ||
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
