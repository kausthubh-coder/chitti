export const title = "A bot at work: messages, workers, pause, Stop, restarts";
const waiting = (v: any, k: "m" | "r") =>
  Object.values<any>(v.queue).reduce((n: number, item: any) => n + item[k], 0);
export const state = (v: any) => {
  if (v.made.m > v.heard.m + waiting(v, "m") + v.dropped.m) return "Message gone";
  if (v.made.r > v.heard.r + waiting(v, "r") + v.held + v.dropped.r) return "Report dropped";
  const running = v.manager === "run" || v.worker === "run";
  if (running && v.paused) return "Working while paused";
  if (v.manager === "run" && v.stopped) return "Working after Stop";
  if (v.manager === "run" && v.cutOffUntold) return "Cut-off job forgotten";
  if (Object.keys(v.queue).length && v.manager === "none" && !v.paused && !(!v.believe && v.waitTimer))
    return "Work waits, nothing will wake it";
  if (v.paused) return "Paused";
  if (v.stopped && (v.manager !== "none" || v.worker !== "none")) return "Stopping";
  if (!v.believe && Object.keys(v.queue).length && v.manager === "none") return "Out of usage: waiting for the reset";
  if (v.worker === "run") return "Worker on a job";
  if (v.manager === "run") return "Manager answering";
  return "Idle";
};
export const group = (v: any) => {
  if (v.paused) return "paused";
  if (v.manager === "run" || v.worker === "run") return "working";
  return "idle";
};
export const colors = { paused: "orange", working: "teal", idle: "tan" };
const I = "Idle", M = "Manager answering", W = "Worker on a job", S = "Stopping";
const P = "Paused";
const BUSY = "Working while paused", AGAIN = "Working after Stop";
const FORGOT = "Cut-off job forgotten", DROP = "Report dropped";
const GONE = "Message gone";
const STRANDED = "Work waits, nothing will wake it";
const RESTARTS: Record<string, string> = {
  [`${S}|${I}`]: "restart [after Stop]",
};
const arrows: Record<string, string> = {
  [`${I}|${M}`]: "you write",
  [`${M}|${I}`]: "done",
  [`${M}|${W}`]: "hands off a job",
  [`${W}|${M}`]: "worker reports",
  [`${I}|${P}`]: "pause",
  [`${M}|${P}`]: "pause",
  [`${W}|${P}`]: "pause",
  [`${S}|${P}`]: "pause",
  [`${P}|${I}`]: "resume",
  [`${P}|${M}`]: "resume [a message waits]",
  [`${M}|${S}`]: "Stop",
  [`${W}|${S}`]: "Stop",
  [`${S}|${I}`]: "work stops",
  [`${S}|${M}`]: "you write",
};
const shown: Record<string, string[]> = {
  [`${I}|${M}`]: ["YouSend"],
  [`${S}|${I}`]: ["ManagerEndsTurn", "QuietWorkerEnds"],
  [`${W}|${M}`]: ["WorkerReports"],
};
const selfSteps: Record<string, string> = {
  YouSend: "you write",
  ManagerStartsWorker: "hands off a job",
  ManagerEndsTurn: "done",
  WorkerStopsWhilePaused: "worker stops",
  WorkerFinishedAnyway: "worker finishes anyway",
  QuietWorkerEnds: "worker stops",
  YouPause: "pause",
  YouResume: "resume",
  YouPressStop: "Stop",
  WorkerReports: "worker reports",
  WorkerStopReportArrives: "stopped worker reports",
  ChittiRestarts: "Chitti restarts",
  SubscriptionsRunOut: "every login runs out",
  RunnerSeesLimit: "Chitti sees the limit",
  SubscriptionsReset: "a login resets",
  ManagerHitsLimit: "usage runs out mid-answer",
  TimerFires: "the reset time comes",
};
const BUGS = new Set([BUSY, AGAIN, FORGOT, DROP, GONE, STRANDED]);
export const step = (action: string, from: any, to: any) => {
  const a = state(from);
  const b = state(to);
  if (a === b) return selfSteps[action] ?? null;
  if (BUGS.has(b)) return selfSteps[action] ?? null;
  if (action !== "YouPressStop" && JSON.stringify(from.dropped) !== JSON.stringify(to.dropped)) return selfSteps[action] ?? action;
  const pair = `${a}|${b}`;
  if (action === "ChittiRestarts" || action === "ChittiCarriesOn") return RESTARTS[pair] ?? null;
  if (action === "ManagerHitsLimit" || action === "TimerFires") return selfSteps[action];
  const only = shown[pair];
  if (only && !only.includes(action)) return null;
  return arrows[pair] ?? null;
};
