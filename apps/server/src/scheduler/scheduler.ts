import type { ChittiEvent, EventBody, Routine } from "@chitti/core/protocol";
import { isRunning } from "@chitti/core/routineView.logic";
import { fromLocalTime, nextRun, restAfterRun } from "@chitti/core/schedule.logic";
import { isWatch } from "@chitti/core/signals.logic";
import type { EventLog } from "../events/eventLog.ts";
import { routineCommandEvents } from "./requests.logic.ts";

type Clock = { anchor: number; countedFrom: number; ran: boolean };

const newClock = ({ lastRunAt, createdAt }: Routine): Clock => ({
  anchor: lastRunAt ?? createdAt,
  countedFrom: createdAt,
  ran: false,
});

function routineUpcoming(
  { enabled, schedule }: Routine,
  paused: boolean,
  { anchor, countedFrom, ran }: Clock,
): NonNullable<Routine["upcoming"]> | null {
  if (!enabled) return null;
  if (schedule.kind === "webhook" || isWatch(schedule)) return paused ? null : { kind: "watching" };
  if (ran && schedule.kind === "once") return { kind: "finished" };
  const at = nextRun(schedule, anchor, countedFrom);
  if (at === null) return { kind: schedule.kind === "once" ? "missed" : "finished" };
  return paused ? null : { kind: "scheduled", at };
}

export function openRoutineScheduleView(log: EventLog) {
  const clocks = new Map<string, Pick<Routine, "botId" | "enabled" | "schedule"> & Clock>();
  const paused = new Set<string>();

  function advance(event: ChittiEvent): string[] {
    switch (event.type) {
      case "routine.added": {
        const { id, botId, schedule, enabled } = event.routine;
        clocks.set(id, { botId, schedule, enabled, ...newClock(event.routine) });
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
          const { schedule } = clock;
          if (
            patch.schedule.kind !== "every" ||
            schedule.kind !== "every" ||
            patch.schedule.minutes !== schedule.minutes
          )
            clock.countedFrom = event.at;
          clock.schedule = patch.schedule;
          clock.anchor = event.at;
          clock.ran = false;
        }
        return [routineId];
      }
      case "routine.run.started":
      case "routine.ran": {
        if (event.type === "routine.run.started" && !event.causes.some((cause) => cause.type === "schedule")) return [];
        const clock = clocks.get(event.routineId);
        if (!clock) return [];
        if (clock.schedule.kind === "once") {
          if (event.type !== "routine.run.started") return [];
          clock.ran ||=
            event.at >= fromLocalTime(clock.schedule.at) ||
            event.causes.some(({ sourceId }) => sourceId.startsWith("schedule:"));
        } else clock.anchor = event.at + restAfterRun(clock.schedule);
        return [event.routineId];
      }
      case "routine.skipped": {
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
        clocks.get(routine.id) ?? newClock(routine),
      );
      const prior = routine.upcoming;
      if (prior === upcoming || (prior && prior.kind !== "scheduled" && prior.kind === upcoming?.kind)) continue;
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
      "routine.skipped",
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

export function createScheduler(opts: { log: EventLog; everyMs?: number }) {
  function tick(now = Date.now()) {
    for (const id of Object.keys(opts.log.state().routines)) {
      const state = opts.log.state();
      const r = state.routines[id];
      if (!r?.enabled || state.bots[r.botId]?.bot.paused) continue;
      const upcoming = r.upcoming ?? routineUpcoming(r, false, newClock(r));
      if (upcoming?.kind !== "scheduled" || upcoming.at > now) continue;
      if (r.schedule.kind === "every" && isRunning(state, id)) {
        opts.log.append({ type: "routine.skipped", routineId: id });
        continue;
      }
      const events = routineCommandEvents(state, [{ type: "routine.ran", routineId: id, source: "schedule" }]);
      if (events.length) opts.log.append(...events);
    }
  }

  const timer = setInterval(tick, opts.everyMs ?? 30_000);
  return { tick, stop: () => clearInterval(timer) };
}
