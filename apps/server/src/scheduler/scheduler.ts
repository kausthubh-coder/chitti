import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EventBody, Routine } from "@chitti/core/protocol";
import { nextRun } from "@chitti/core/schedule.logic";
import { isWatch } from "@chitti/core/signals.logic";
import type { EventLog } from "../events/eventLog.ts";

export const TIDY_HOUR = 3;

export function tidyDue(lastDay: string | null, now: Date) {
  return now.getHours() >= TIDY_HOUR && lastDay !== now.toDateString();
}

function routineUpcoming(routine: Routine, paused: boolean): NonNullable<Routine["upcoming"]> | null {
  if (!routine.enabled || paused) return null;
  if (routine.schedule.kind === "webhook" || isWatch(routine.schedule)) return { kind: "watching" };
  return { kind: "scheduled", at: nextRun(routine.schedule, routine.lastRunAt ?? routine.createdAt) };
}

export function openRoutineScheduleView(log: EventLog) {
  function refresh(routineIds: string[]) {
    const state = log.state();
    const events: EventBody[] = [];
    for (const routineId of routineIds) {
      const routine = state.routines[routineId];
      if (!routine) continue;
      const upcoming = routineUpcoming(routine, state.bots[routine.botId]?.bot.paused === true);
      const prior = routine.upcoming;
      if (prior === upcoming || (prior?.kind === "watching" && upcoming?.kind === "watching")) continue;
      if (prior?.kind === "scheduled" && upcoming?.kind === "scheduled" && prior.at === upcoming.at) continue;
      events.push({ type: "routine.upcoming", routineId, upcoming });
    }
    if (events.length) log.append(...events);
  }

  refresh(Object.keys(log.state().routines));
  return log.subscribe((event) => {
    switch (event.type) {
      case "routine.added":
        refresh([event.routine.id]);
        break;
      case "routine.updated":
      case "routine.ran":
        refresh([event.routineId]);
        break;
      case "signals.ran":
        refresh(event.routineIds);
        break;
      case "bot.updated":
        if (event.patch.paused !== undefined)
          refresh(
            Object.values(log.state().routines)
              .filter((r) => r.botId === event.botId)
              .map((r) => r.id),
          );
        break;
    }
  });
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
    for (const r of Object.values(opts.log.state().routines)) {
      const upcoming = routineUpcoming(r, opts.log.state().bots[r.botId]?.bot.paused === true);
      if (upcoming?.kind === "scheduled" && upcoming.at <= now)
        opts.log.append({ type: "routine.ran", routineId: r.id, source: "schedule" });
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
