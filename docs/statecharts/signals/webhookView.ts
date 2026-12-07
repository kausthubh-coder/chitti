export const title = "A webhook starts a routine";

export function state(v: { running: boolean; pending: number; ended: string }) {
  if (v.running) return "Bot runs the routine";
  if (v.pending) return "Signed webhook waits";
  if (v.ended === "failed") return "Failed, phone buzzes";
  if (v.ended === "skipped") return "Skipped: Stop, take-over or restart";
  if (v.ended === "done") return "Done";
  return "Waiting for a webhook";
}
