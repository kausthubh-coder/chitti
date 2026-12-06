import type { HarnessName } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import type { Limits } from "../harness/harness.ts";
import { type Activity, attribute, currentWindow, pace } from "./attribution.logic.ts";
import type { Ledger } from "./ledger.ts";
import { readT3Turns } from "./t3.ts";

const DAY = 86_400_000;
export const HEAT_DAYS = 84;
const WINDOW_MINS: Record<string, number> = {
  "5-hour": 300,
  weekly: 10_080,
  "weekly Opus": 10_080,
  "weekly Sonnet": 10_080,
};

export function chittiActivity(log: EventLog, harness: HarnessName, from: number, now: number): Activity[] {
  const open = new Map<string, { who: string; start: number }>();
  const out: Activity[] = [];
  for (const e of log.ofTypes(["turn.started", "turn.ended", "work.started", "work.ended"], from - DAY)) {
    if (e.type === "turn.started" && e.harness === harness) open.set(e.turnId, { who: e.botId, start: e.at });
    if (e.type === "work.started" && (e.harness ?? "codex") === harness)
      open.set(e.workId, { who: e.botId, start: e.at });
    if (e.type === "turn.ended" || e.type === "work.ended") {
      const id = e.type === "turn.ended" ? e.turnId : e.workId;
      const o = open.get(id);
      if (o) out.push({ ...o, end: e.at });
      open.delete(id);
    }
  }
  for (const o of open.values()) out.push({ ...o, end: now });
  return out.filter((a) => a.end >= from);
}

export function usageView(deps: {
  log: EventLog;
  ledger: Ledger;
  t3Db: string;
  limits: Partial<Record<HarnessName, Limits | null>>;
  now?: number;
}) {
  const now = deps.now ?? Date.now();
  const windows = (h: HarnessName) =>
    (deps.limits[h]?.windows ?? []).map((w) => ({
      id: w.id,
      label: w.label,
      usedPercent: w.usedPercent,
      resetsAt: w.resetsAt,
      pace: pace(w.resetsAt, WINDOW_MINS[w.label] ?? 10_080, now),
    }));

  const codex = windows("codex");
  const main = codex[0] ?? null;
  let share = null;
  if (main) {
    const samples = currentWindow(deps.ledger.samples("codex", main.id, now - 8 * DAY));
    const from = samples[0]?.at ?? now;
    const activity = [
      ...chittiActivity(deps.log, "codex", from, now),
      ...readT3Turns(deps.t3Db, from - DAY, "codex", now).map((t) => ({
        who: "T3 threads",
        start: t.start,
        end: t.end,
      })),
    ];
    const s = attribute(samples, activity);
    share = {
      from,
      samples: samples.length,
      mine: s.mine,
      friend: s.friend,
      unknown: s.unknown,
      parts: Object.entries(s.byWho)
        .map(([who, pct]) => ({ who, pct }))
        .sort((a, b) => b.pct - a.pct),
    };
  }

  const start = new Date(now - (HEAT_DAYS - 1) * DAY);
  start.setHours(0, 0, 0, 0);
  const dayIndex = (at: number) => Math.floor((at - start.getTime()) / DAY);
  const heat = Array.from({ length: HEAT_DAYS }, () => 0);
  for (const e of deps.log.ofTypes(["turn.ended"], start.getTime()))
    if (e.type === "turn.ended") heat[dayIndex(e.at)]! += e.tokens ?? 0;
  for (const t of readT3Turns(deps.t3Db, start.getTime(), null, now)) {
    const i = dayIndex(t.start);
    if (i >= 0 && i < HEAT_DAYS) heat[i]! += t.tokens;
  }
  return {
    codex: { windows: codex, share, blocked: deps.limits.codex?.blocked ?? false },
    claude: { windows: windows("claude"), blocked: deps.limits.claude?.blocked ?? false },
    tokensToday: heat.at(-1) ?? 0,
    heat,
    heatStart: start.getTime(),
    timings: deps.ledger.timings(now),
  };
}
