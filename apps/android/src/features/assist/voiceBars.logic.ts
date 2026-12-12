import type { NativeCallState } from "../../../modules/chitti-notifications";

export const BAR_REST = [4, 6, 8, 5, 4] as const;
export const BAR_PEAK = [11, 16, 20, 14, 9] as const;
const ATTACK_MS = [60, 45, 30, 50, 70] as const;
const RELEASE_MS = [240, 200, 170, 210, 260] as const;
export const LEVEL_STALE_MS = 250;
export const TALKING_LEVEL = 0.1;
export const TALKING_HOLD_MS = 700;

export function talkingUntil(until: number, botLevel: number, now: number): number {
  return botLevel >= TALKING_LEVEL ? now + TALKING_HOLD_MS : until;
}

export function followLevel(current: number, target: number, dtMs: number, bar: number): number {
  "worklet";
  const tau = target > current ? ATTACK_MS[bar]! : RELEASE_MS[bar]!;
  return current + (target - current) * (1 - Math.exp(-dtMs / tau));
}

export function barHeight(bar: number, envelope: number): number {
  "worklet";
  const rest = BAR_REST[bar]!;
  return rest + (BAR_PEAK[bar]! - rest) * Math.min(1, Math.max(0, envelope));
}

export type VoiceActivity = "starting" | "ready" | "hearing" | "speaking";

export const INPUT_HOLD_MS = 320;

export function voiceActivity(
  mic: boolean,
  you: number,
  bot: number,
  previous: VoiceActivity,
  now: number,
  until: number,
) {
  if (mic && you >= TALKING_LEVEL && you > bot) return { state: "hearing" as const, until: now + INPUT_HOLD_MS };
  if (bot >= TALKING_LEVEL) return { state: "speaking" as const, until: talkingUntil(until, bot, now) };
  if (now < until && (previous === "speaking" || mic)) return { state: previous, until };
  return { state: mic ? ("ready" as const) : ("starting" as const), until: 0 };
}

export function voiceStatus(state: VoiceActivity, name: string, picked: boolean) {
  switch (state) {
    case "starting":
      return voiceStartup("idle", false).label;
    case "ready":
      return picked ? `${name} · listening` : "Listening";
    case "hearing":
      return "Hearing you";
    case "speaking":
      return `${name} is speaking`;
  }
}

export function waveTarget(you: number, bot: number) {
  return Math.sqrt(Math.min(1, Math.max(0, Math.max(you, bot) - 0.035) * 1.3));
}

export function voiceStartup(phase: NativeCallState["phase"], delayed: boolean) {
  if (phase === "error" || (delayed && phase === "idle")) return { label: "Try voice again", retry: true };
  if (delayed && phase === "live") return { label: "Waiting for mic…", retry: false };
  if (delayed) return { label: "Still connecting…", retry: false };
  return { label: "Starting voice…", retry: false };
}
