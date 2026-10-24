import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isDue } from "@chitti/core/schedule.logic";
import type { EventLog } from "../events/eventLog.ts";

export const TIDY_HOUR = 3;

export function tidyDue(lastDay: string | null, now: Date) {
  return now.getHours() >= TIDY_HOUR && lastDay !== now.toDateString();
}

export function createScheduler(opts: {
  log: EventLog;
  home: string;
  tidy: () => Promise<unknown>;
  report?: (line: string) => void;
  everyMs?: number;
}) {
  const stamp = join(opts.home, "tidy-last");
  let tidying = false;

  function tick(now = Date.now()) {
    for (const r of Object.values(opts.log.state().routines)) {
      if (r.enabled && isDue(r.schedule, r.lastRunAt, r.createdAt, now))
        opts.log.append({ type: "routine.ran", routineId: r.id });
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
  }

  const timer = setInterval(tick, opts.everyMs ?? 30_000);
  return { tick, stop: () => clearInterval(timer) };
}
