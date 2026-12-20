import { looksSecret, SECRET_HIDDEN } from "@chitti/core/phone.logic";
import type { ChittiEvent, RoutineRun, RoutineRunStatus } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";

export type RunRequest = Pick<RoutineRun, "routineId" | "title" | "causes">;

export function routineRunSummary(text: string) {
  if (looksSecret(text)) return SECRET_HIDDEN;
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 200 ? `${flat.slice(0, 199)}…` : flat;
}

export function openRoutineHistory(log: EventLog) {
  const runs = new Map<string, RoutineRun>();
  const byRoutine = new Map<string, string[]>();
  const awaitingMessage = new Map<string, Set<string>>();

  function apply(event: ChittiEvent) {
    switch (event.type) {
      case "routine.run.started": {
        const { id, routineId, botId, title, causes } = event;
        runs.set(id, {
          id,
          routineId,
          botId,
          title,
          causes: [...causes],
          startedAt: event.at,
          steps: [],
          outcome: null,
        });
        const waiting = awaitingMessage.get(botId) ?? new Set<string>();
        waiting.add(id);
        awaitingMessage.set(botId, waiting);
        const ids = byRoutine.get(routineId) ?? [];
        ids.push(id);
        byRoutine.set(routineId, ids);
        break;
      }
      case "item.added":
        if (event.item.kind === "bot") awaitingMessage.delete(event.item.botId);
        break;
      case "routine.run.causes":
        runs.get(event.id)?.causes.push(...event.causes);
        break;
      case "routine.run.step":
        runs.get(event.id)?.steps.push({ at: event.at, summary: event.summary });
        break;
      case "routine.run.ended": {
        const run = runs.get(event.id);
        if (!run || run.outcome) break;
        const silent = awaitingMessage.get(run.botId)?.delete(run.id);
        const reason =
          silent && event.status === "done" && event.reason === "The bot finished the run."
            ? "The bot finished without posting a message."
            : event.reason;
        run.outcome = { status: event.status, at: event.at, reason };
        break;
      }
    }
  }

  for (const event of log.ofTypes(
    ["routine.run.started", "routine.run.causes", "routine.run.step", "routine.run.ended", "item.added"],
    0,
  ))
    apply(event);
  const close = log.subscribe(apply);
  const interruptedBots = new Set<string>();
  const interruptedRuns = new Set<string>();
  for (const run of runs.values())
    if (!run.outcome) {
      interruptedBots.add(run.botId);
      interruptedRuns.add(run.id);
      const causes = new Set(run.causes.filter((cause) => cause.type !== "schedule").map((cause) => cause.sourceId));
      const signalIds = (log.state().bots[run.botId]?.signals?.pending ?? [])
        .map(({ signal }) => signal.id)
        .filter((id) => causes.has(id));
      log.append(...(signalIds.length ? [{ type: "signals.discarded" as const, botId: run.botId, signalIds }] : []), {
        type: "routine.run.ended",
        id: run.id,
        botId: run.botId,
        status: "skipped",
        reason: "Chitti restarted during the run.",
      });
    }

  return {
    close,
    interruptedBots,
    interruptedRuns,
    list(routineId: string, before: string | null) {
      const ids = byRoutine.get(routineId) ?? [];
      const end = before ? ids.indexOf(before) : ids.length;
      if (end < 0) return { runs: [], before: null };
      const start = Math.max(0, end - 25);
      const page = ids.slice(start, end).reverse();
      return { runs: page.map((id) => runs.get(id)!), before: start > 0 ? page.at(-1)! : null };
    },
  };
}

export type RunOutcome = { status: RoutineRunStatus; reason: string };
