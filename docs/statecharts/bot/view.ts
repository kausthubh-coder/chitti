export const title = "A bot at work: messages, workers, take-overs, Stop, restarts";
export const state = (v: any) => {
  if (v.messageLost) return "Message gone";
  if (v.reportLost) return "Report dropped";
  const running = v.manager === "run" || v.worker === "run";
  if (running && v.youHold) return "Working while you drive";
  if (v.manager === "run" && v.stopped) return "Working after Stop";
  if (v.manager === "run" && v.cutOffUntold) return "Cut-off job forgotten";
  if (v.pausedFor.includes("you")) return "Paused: you have its browser";
  if (v.pausedFor.includes("other")) return "Paused: another bot has the apps";
  if (v.stopped && (v.manager !== "none" || v.worker !== "none")) return "Stopping";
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
  [`${PY}|${M}`]: ["YouGiveBack"],
  [`${PY}|${I}`]: ["YouGiveBack"],
  [`${W}|${M}`]: ["WorkerReports"],
  [`${PO}|${M}`]: ["OtherFreesApps"],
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
};
export const step = (action: string, from: any, to: any) => {
  const a = state(from);
  const b = state(to);
  if (a === b) return selfSteps[action] ?? null;
  const pair = `${a}|${b}`;
  if (action === "ChittiRestarts") return RESTARTS[pair] ?? null;
  const only = shown[pair];
  if (only && !only.includes(action)) return null;
  return arrows[pair] ?? null;
};
