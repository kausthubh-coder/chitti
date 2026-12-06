import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDue } from "@chitti/core/schedule.logic";
import { isWatch } from "@chitti/core/signals.logic";
import type { EventLog } from "../events/eventLog.ts";

export const TIDY_HOUR = 3;

export function tidyDue(lastDay: string | null, now: Date) {
  return now.getHours() >= TIDY_HOUR && lastDay !== now.toDateString();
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
      if (
        !opts.log.state().bots[r.botId]?.bot.paused &&
        r.enabled &&
        r.schedule.kind !== "webhook" &&
        !isWatch(r.schedule) &&
        isDue(r.schedule, r.lastRunAt, r.createdAt, now)
      )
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
