import type { HarnessName } from "@chitti/core/protocol";
import { usageWindowPace } from "@chitti/core/usage.logic";
import type { EventLog } from "../events/eventLog.ts";
import type { Limits } from "../harness/harness.ts";
import { type Activity, attribute, currentWindow } from "./attribution.logic.ts";
import type { Ledger } from "./ledger.ts";
import type { openT3Usage } from "./t3.ts";

const DAY = 86_400_000;
export const HEAT_DAYS = 84;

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

export async function usageView(deps: {
  log: EventLog;
  ledger: Ledger;
  t3: Pick<ReturnType<typeof openT3Usage>, "read">;
  limits: Record<string, Limits | null | undefined>;
  now?: number;
}) {
  const now = deps.now ?? Date.now();
  const windows = (h: HarnessName) =>
    (deps.limits[h]?.windows ?? []).map((w) => ({
      id: w.id,
      label: w.label,
      usedPercent: w.usedPercent,
      resetsAt: w.resetsAt,
      pace: usageWindowPace(w.resetsAt, w.label, now),
    }));

  const codex = windows("codex");
  const main = codex[0] ?? null;
  const samples = main ? currentWindow(deps.ledger.samples("codex", main.id, now - 8 * DAY)) : [];
  const from = samples[0]?.at ?? now;
  const activity = main ? chittiActivity(deps.log, "codex", from, now) : [];

  const start = new Date(now - (HEAT_DAYS - 1) * DAY);
  start.setHours(0, 0, 0, 0);
  const heat = Array.from({ length: HEAT_DAYS }, () => 0);
  for (const e of deps.log.ofTypes(["turn.ended"], start.getTime()))
    if (e.type === "turn.ended") heat[Math.floor((e.at - start.getTime()) / DAY)]! += e.tokens ?? 0;
  const timings = deps.ledger.timings(now);

  const t3 = await deps.t3.read({
    codexFrom: main ? from - DAY : null,
    daysFrom: start.getTime(),
    days: HEAT_DAYS,
    now,
  });
  t3.tokensByDay.forEach((tokens, day) => {
    heat[day]! += tokens;
  });
  let share = null;
  if (main) {
    const s = attribute(samples, [...activity, ...t3.codexTurns.map((turn) => ({ who: "T3 threads", ...turn }))]);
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
  return {
    codex: { windows: codex, share, blocked: deps.limits.codex?.blocked ?? false },
    claude: { windows: windows("claude"), blocked: deps.limits.claude?.blocked ?? false },
    tokensToday: heat.at(-1) ?? 0,
    heat,
    heatStart: start.getTime(),
    timings,
  };
}
