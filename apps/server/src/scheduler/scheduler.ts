import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChittiEvent, EventBody, Routine } from "@chitti/core/protocol";
import { nextRun } from "@chitti/core/schedule.logic";
import { isWatch } from "@chitti/core/signals.logic";
import type { EventLog } from "../events/eventLog.ts";
import { routineCommandEvents } from "./requests.logic.ts";

export const TIDY_HOUR = 3;

export function tidyDue(lastDay: string | null, now: Date) {
  return now.getHours() >= TIDY_HOUR && lastDay !== now.toDateString();
}

function routineUpcoming(routine: Routine, paused: boolean, anchor: number): NonNullable<Routine["upcoming"]> | null {
  if (!routine.enabled || paused) return null;
  if (routine.schedule.kind === "webhook" || isWatch(routine.schedule)) return { kind: "watching" };
  return { kind: "scheduled", at: nextRun(routine.schedule, anchor) };
}

export function openRoutineScheduleView(log: EventLog) {
  const clocks = new Map<string, Pick<Routine, "botId" | "enabled" | "schedule"> & { anchor: number }>();
  const paused = new Set<string>();

  function advance(event: ChittiEvent): string[] {
    switch (event.type) {
      case "routine.added": {
        const { id, botId, schedule, enabled, lastRunAt, createdAt } = event.routine;
        clocks.set(id, { botId, schedule, enabled, anchor: lastRunAt ?? createdAt });
        return [id];
      }
      case "routine.removed":
        clocks.delete(event.routineId);
        return [];
      case "routine.updated": {
        const { routineId, patch } = event;
        const clock = clocks.get(routineId);
        if (!clock) return [];
        if (patch.enabled && !clock.enabled) clock.anchor = event.at;
        clock.enabled = patch.enabled ?? clock.enabled;
        if (patch.schedule && JSON.stringify(patch.schedule) !== JSON.stringify(clock.schedule)) {
          clock.schedule = patch.schedule;
          clock.anchor = event.at;
        }
        return [routineId];
      }
      case "routine.run.started":
      case "routine.ran": {
        if (event.type === "routine.run.started" && !event.causes.some((cause) => cause.type === "schedule")) return [];
        const clock = clocks.get(event.routineId);
        if (clock) clock.anchor = event.at;
        return [event.routineId];
      }
      case "bot.deleted":
      case "bot.updated": {
        if (event.type === "bot.updated" && event.patch.paused === undefined) return [];
        const wasPaused = paused.delete(event.botId);
        if (event.type === "bot.updated" && event.patch.paused) paused.add(event.botId);
        const ids: string[] = [];
        for (const [id, clock] of clocks) {
          if (clock.botId !== event.botId) continue;
          if (event.type === "bot.deleted") clocks.delete(id);
          else {
            if (wasPaused && !event.patch.paused) clock.anchor = event.at;
            ids.push(id);
          }
        }
        return ids;
      }
      default:
        return [];
    }
  }

  function refresh(routineIds: string[]) {
    if (!routineIds.length) return;
    const state = log.state();
    const events: EventBody[] = [];
    for (const routineId of routineIds) {
      const routine = state.routines[routineId];
      if (!routine) continue;
      const upcoming = routineUpcoming(
        routine,
        state.bots[routine.botId]?.bot.paused === true,
        clocks.get(routine.id)?.anchor ?? routine.createdAt,
      );
      const prior = routine.upcoming;
      if (prior === upcoming || (prior?.kind === "watching" && upcoming?.kind === "watching")) continue;
      if (prior?.kind === "scheduled" && upcoming?.kind === "scheduled" && prior.at === upcoming.at) continue;
      events.push({ type: "routine.upcoming", routineId, upcoming });
    }
    if (events.length) log.append(...events);
  }

  for (const event of log.ofTypes(
    [
      "routine.added",
      "routine.updated",
      "routine.removed",
      "routine.ran",
      "routine.run.started",
      "bot.updated",
      "bot.deleted",
    ],
    0,
  ))
    advance(event);
  refresh(Object.keys(log.state().routines));
  return log.subscribe((event) => refresh(advance(event)));
}

export function createScheduler(opts: {
  log: EventLog;
  home: string;
  tidy: () => Promise<unknown>;
  takeNotes?: () => Promise<unknown>;
  report?: (line: string) => void;
  everyMs?: number;
}) {
  const stamp = join(opts.home, "tidy-last");
  let tidying = false;
  let noting = false;

  function tick(now = Date.now()) {
    for (const id of Object.keys(opts.log.state().routines)) {
      const state = opts.log.state();
      const r = state.routines[id];
      if (!r?.enabled || state.bots[r.botId]?.bot.paused) continue;
      const upcoming = r.upcoming ?? routineUpcoming(r, false, r.lastRunAt ?? r.createdAt);
      if (upcoming?.kind !== "scheduled" || upcoming.at > now) continue;
      const events = routineCommandEvents(state, [{ type: "routine.ran", routineId: id, source: "schedule" }]);
      if (events.length) opts.log.append(...events);
    }
    const last = existsSync(stamp) ? readFileSync(stamp, "utf8").trim() : null;
    if (!tidying && tidyDue(last, new Date(now))) {
      tidying = true;
      writeFileSync(stamp, new Date(now).toDateString());
      opts
        .tidy()
        .catch((error) => opts.report?.(`nightly tidy failed: ${error instanceof Error ? error.message : error}`))
        .finally(() => {
          tidying = false;
        });
    }
    if (!noting && opts.takeNotes) {
      noting = true;
      opts
        .takeNotes()
        .catch((error) => opts.report?.(`taking notes failed: ${error instanceof Error ? error.message : error}`))
        .finally(() => {
          noting = false;
        });
    }
  }

  const timer = setInterval(tick, opts.everyMs ?? 30_000);
  return { tick, stop: () => clearInterval(timer) };
}
