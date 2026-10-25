import type { BotState } from "./protocol.ts";

export function crewLine(s: Pick<BotState, "turn" | "harness" | "work">): string {
  if (s.turn?.harness === "codex") return "Sol is on it while Opus is at its limit";
  if (s.turn && s.work) return "Opus is managing, Sol is working";
  if (s.turn) return "Opus is on it";
  if (s.harness) return "Opus manages, Sol does the heavy lifting";
  return "Hasn't worked yet";
}
