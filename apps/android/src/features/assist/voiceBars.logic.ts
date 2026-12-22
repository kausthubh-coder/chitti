import type { CallVoiceState } from "@chitti/core/call.logic";
import type { NativeCallState } from "../../../modules/chitti-notifications";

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

export const WAVE_RADIUS = 10;

export function waveHeights(samples: number[], dt: number, previous: number[]) {
  "worklet";
  return previous.map((height, distance) => {
    const tap = Math.round((distance / WAVE_RADIUS) * 2);
    return followLevel(height, samples[distance] ?? 0, dt, 2 + tap);
  });
}

export const PILL_SIDE = 3;
export const PILL_REST = 6;
export const PILL_PEAK = 32;

export function pillLevel(envelopes: number[], position: number, phase: number) {
  "worklet";
  const reach = Math.min(1, Math.abs(position) / PILL_SIDE);
  const distance = reach * WAVE_RADIUS * 0.6;
  const near = Math.floor(distance);
  const blend = distance - near;
  const level = (envelopes[near] ?? 0) * (1 - blend) + (envelopes[Math.min(near + 1, WAVE_RADIUS)] ?? 0) * blend;
  const taper = 1 - 0.38 * reach * reach;
  const sway = 0.8 + 0.2 * Math.sin(phase * 2.3 + position * 1.9);
  return Math.min(1, level * taper * sway);
}

export function pillHeight(level: number) {
  "worklet";
  return PILL_REST + (PILL_PEAK - PILL_REST) * Math.min(1, Math.max(0, level));
}

export function pillSweep(sweep: number, position: number) {
  "worklet";
  const center = -PILL_SIDE - 1.5 + sweep * (2 * PILL_SIDE + 3);
  return Math.max(0, 1 - Math.abs(center - position) / 1.6);
}

export function voiceDisplay(
  activity: VoiceActivity,
  name: string,
  phase: NativeCallState["phase"],
  delayed: boolean,
  voice: CallVoiceState = "listening",
) {
  if (activity === "starting") {
    const startup = voiceStartup(phase, delayed);
    if (startup.retry) return { mode: "retry", label: "Retry voice", description: startup.label } as const;
    if (delayed)
      return {
        mode: phase === "live" ? "micDelay" : "networkDelay",
        label: phase === "live" ? "Mic not ready" : "Slow connection",
        description: startup.label,
      } as const;
    return { mode: "pending", label: name, description: startup.label } as const;
  }
  if (activity === "ready" && voice === "thinking")
    return { mode: "thinking", label: "Thinking", description: `${name} is thinking` } as const;
  return {
    mode: activity,
    label: activity === "ready" ? "Listening" : activity === "hearing" ? "You" : name,
    description: voiceStatus(activity, name, false),
  } as const;
}
