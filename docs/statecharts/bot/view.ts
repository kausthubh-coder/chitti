export const title = "A bot at work: messages, workers, take-overs, Stop, restarts";
export const state = (v: any) => {
  if (v.messageLost) return "Message gone";
  if (v.reportLost) return "Report dropped";
  const running = v.manager === "run" || v.worker === "run";
  if (running && v.youHold) return "Working while you drive";
  if (v.manager === "run" && v.stopped) return "Working after Stop";
  if (v.manager === "run" && v.cutOffUntold) return "Cut-off job forgotten";
  if (v.pause === "you") return "Paused: you have its browser";
  if (v.pause === "other") return "Paused: another bot has the apps";
  if (v.stopped && (v.manager !== "none" || v.worker !== "none")) return "Stopping";
  if (v.worker === "run") return "Worker on a job";
  if (v.manager === "run") return "Manager answering";
  return "Idle";
};
export const group = (v: any) => {
  if (v.pause !== "no") return "paused";
  if (v.manager === "run" || v.worker === "run") return "working";
  return "idle";
};
export const colors = { paused: "orange", working: "teal", idle: "tan" };
const I = "Idle", M = "Manager answering", W = "Worker on a job", S = "Stopping";
const PY = "Paused: you have its browser", PO = "Paused: another bot has the apps";
const BUSY = "Working while you drive", AGAIN = "Working after Stop";
const FORGOT = "Cut-off job forgotten", DROP = "Report dropped";
const GONE = "Message gone";
const arrows: Record<string, string> = {
  [`${I}|${M}`]: "you write",
  [`${M}|${I}`]: "done",
  [`${M}|${W}`]: "hands off a job",
  [`${W}|${M}`]: "worker reports",
  [`${I}|${PY}`]: "take over",
  [`${M}|${PY}`]: "take over",
  [`${W}|${PY}`]: "take over",
  [`${PY}|${I}`]: "give back",
  [`${PY}|${M}`]: "give back",
  [`${M}|${PO}`]: "needs the apps",
  [`${W}|${PO}`]: "needs the apps",
  [`${PO}|${M}`]: "apps free",
  [`${M}|${S}`]: "Stop",
  [`${W}|${S}`]: "Stop",
  [`${S}|${I}`]: "work stops",
  [`${PY}|${FORGOT}`]: "give back [a message waits]",
  [`${FORGOT}|${I}`]: "done",
  [`${PO}|${BUSY}`]: "apps free [you took over]",
  [`${BUSY}|${M}`]: "give back",
  [`${PY}|${AGAIN}`]: "give back [you pressed Stop]",
  [`${S}|${AGAIN}`]: "restart",
  [`${AGAIN}|${I}`]: "done",
  [`${PY}|${DROP}`]: "worker finishes anyway",
  [`${DROP}|${M}`]: "give back",
  [`${PY}|${GONE}`]: "restart [a message waits]",
  [`${GONE}|${M}`]: "you write",
};
const selfSteps: Record<string, string> = {
  YouSend: "you write",
  ManagerStartsWorker: "hands off a job",
  ManagerEndsTurn: "done",
  WorkerStopsWhilePaused: "worker stops",
  QuietWorkerEnds: "worker stops",
  YouTakeOver: "take over",
  OtherTakesApps: "another bot takes the apps",
  OtherFreesApps: "apps free",
  YouPressStop: "Stop",
  YouGiveBack: "give back",
};
export const step = (action: string, from: any, to: any) =>
  state(from) === state(to) ? (selfSteps[action] ?? null) : (arrows[`${state(from)}|${state(to)}`] ?? null);
