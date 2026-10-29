import type { BotState } from "./protocol.ts";

export function crewLine(s: Pick<BotState, "turn" | "harness" | "works">): string {
  const working = s.works?.length ?? 0;
  if (s.turn?.harness === "codex") return "Sol is on it while Opus is at its limit";
  if (s.turn && working > 1) return `Opus is managing, ${working} workers are on it`;
  if (s.turn && working)
    return s.works?.[0]?.harness === "claude"
      ? "Opus is managing, an Opus worker is on it"
      : "Opus is managing, Sol is working";
  if (s.turn) return "Opus is on it";
  if (s.harness) return "Opus manages, Sol does the heavy lifting";
  return "Hasn't worked yet";
}
