export const title = "A bot at work: messages, workers, take-overs, Stop, restarts";
const waiting = (v: any, k: "m" | "r") =>
  Object.values<any>(v.queue).reduce((n: number, item: any) => n + item[k], 0);
export const state = (v: any) => {
  if (v.made.m > v.heard.m + waiting(v, "m") + v.dropped.m) return "Message gone";
  if (v.made.r > v.heard.r + waiting(v, "r") + v.held + v.dropped.r) return "Report dropped";
  const running = v.manager === "run" || v.worker === "run";
  if (running && v.youHold) return "Working while you drive";
  if (v.manager === "run" && v.stopped) return "Working after Stop";
  if (v.manager === "run" && v.cutOffUntold) return "Cut-off job forgotten";
  if (Object.keys(v.queue).length && v.manager === "none" && !v.pausedFor.length && !(!v.believe && v.waitTimer))
    return "Work waits, nothing will wake it";
  if (v.pausedFor.includes("you")) return "Paused: you have its browser";
  if (v.pausedFor.includes("other")) return "Paused: another bot has the apps";
  if (v.stopped && (v.manager !== "none" || v.worker !== "none")) return "Stopping";
  if (!v.believe && Object.keys(v.queue).length && v.manager === "none") return "Out of usage: waiting for the reset";
  if (v.worker === "run") return "Worker on a job";
  if (v.manager === "run") return "Manager answering";
  return "Idle";
};
export const group = (v: any) => {
  if (v.pausedFor.length) return "paused";
  if (v.manager === "run" || v.worker === "run") return "working";
  return "idle";
};
export const colors = { paused: "orange", working: "teal", idle: "tan" };
const I = "Idle", M = "Manager answering", W = "Worker on a job", S = "Stopping";
const PY = "Paused: you have its browser", PO = "Paused: another bot has the apps";
const BUSY = "Working while you drive", AGAIN = "Working after Stop";
const FORGOT = "Cut-off job forgotten", DROP = "Report dropped";
const GONE = "Message gone";
const STRANDED = "Work waits, nothing will wake it";
const RESTARTS: Record<string, string> = {
  [`${S}|${I}`]: "restart [after Stop]",
  [`${PY}|${M}`]: "restart [a message waits]",
};
const arrows: Record<string, string> = {
  [`${I}|${M}`]: "you write",
  [`${M}|${I}`]: "done",
  [`${M}|${W}`]: "hands off a job",
  [`${W}|${M}`]: "worker reports",
  [`${I}|${PY}`]: "take over",
  [`${M}|${PY}`]: "take over",
  [`${W}|${PY}`]: "take over",
  [`${S}|${PY}`]: "take over",
  [`${PO}|${PY}`]: "take over",
  [`${PY}|${I}`]: "give back",
  [`${PY}|${M}`]: "give back",
  [`${PY}|${PO}`]: "give back [another bot still has the apps]",
  [`${M}|${PO}`]: "needs the apps",
  [`${W}|${PO}`]: "needs the apps",
  [`${PO}|${M}`]: "apps free",
  [`${M}|${S}`]: "Stop",
  [`${W}|${S}`]: "Stop",
  [`${S}|${I}`]: "work stops",
  [`${S}|${M}`]: "you write",
};
const shown: Record<string, string[]> = {
  [`${I}|${M}`]: ["YouSend"],
  [`${S}|${I}`]: ["ManagerEndsTurn", "QuietWorkerEnds"],
  [`${PY}|${M}`]: ["ResumeFires"],
  [`${PY}|${I}`]: ["ResumeFires"],
  [`${PY}|${PO}`]: ["ResumeFires"],
  [`${W}|${M}`]: ["WorkerReports"],
  [`${PO}|${M}`]: ["ResumeFires"],
};
const selfSteps: Record<string, string> = {
  YouSend: "you write",
  ManagerStartsWorker: "hands off a job",
  ManagerEndsTurn: "done",
  WorkerStopsWhilePaused: "worker stops",
  WorkerFinishedAnyway: "worker finishes anyway",
  QuietWorkerEnds: "worker stops",
  YouTakeOver: "take over",
  OtherTakesApps: "another bot takes the apps",
  OtherFreesApps: "apps free",
  BotNeedsApps: "needs the apps",
  YouPressStop: "Stop",
  YouGiveBack: "give back",
  ResumeFires: "the bot picks back up",
  WorkerReports: "worker reports",
  WorkerStopReportArrives: "stopped worker reports",
  ChittiRestarts: "Chitti restarts",
  SubscriptionsRunOut: "both subscriptions run out",
  RunnerSeesLimit: "Chitti sees the limit",
  SubscriptionsReset: "the subscriptions reset",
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
  if (action === "ChittiRestarts") return RESTARTS[pair] ?? null;
  if (action === "ManagerHitsLimit" || action === "TimerFires") return selfSteps[action];
  const only = shown[pair];
  if (only && !only.includes(action)) return null;
  return arrows[pair] ?? null;
};
