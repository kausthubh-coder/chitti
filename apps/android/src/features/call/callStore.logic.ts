import type { Bot } from "@chitti/core/protocol";
import type { NativeCallState } from "../../../modules/chitti-notifications";

export type CallPanel = "transcript" | "settings" | "none";
export type NextCall = { bot: Bot; callId: string | null };
export type CallState = NativeCallState & { panel: CallPanel; next: NextCall | null };
export type Sound = { id: string; name: string; kind: "speaker" | "earpiece" | "bluetooth" | "headset" };

export const IDLE: CallState = {
  phase: "idle",
  botId: null,
  callId: null,
  muted: false,
  error: null,
  noVoice: false,
  assistant: false,
  generation: 0,
  ongoing: false,
  reconnecting: false,
  held: false,
  sound: null,
  voice: "listening",
  activity: null,
  heard: null,
  saying: null,
  running: null,
  notice: null,
  panel: "transcript",
  next: null,
};

export function onCall(s: NativeCallState) {
  return (s.phase === "connecting" || s.phase === "live") && (!s.assistant || s.ongoing);
}

export function soundsOf(sound: string | null): { now: Sound | null; choices: Sound[] } {
  if (!sound) return { now: null, choices: [] };
  const { now, choices }: { now: string; choices: Sound[] } = JSON.parse(sound);
  return { now: choices.find((choice) => choice.id === now) ?? null, choices };
}

export function speakerSwap(sound: string | null): Sound | null {
  const { now, choices } = soundsOf(sound);
  if (now?.kind !== "speaker") return choices.find((choice) => choice.kind === "speaker") ?? null;
  const order = ["bluetooth", "headset", "earpiece"];
  return choices
    .filter((choice) => choice.kind !== "speaker")
    .reduce<Sound | null>(
      (best, choice) => (!best || order.indexOf(choice.kind) < order.indexOf(best.kind) ? choice : best),
      null,
    );
}

export function createCallStore(read: () => NativeCallState | undefined) {
  const listeners = new Set<() => void>();
  let native = read();
  let current: CallState = { ...IDLE, ...native };

  function publish(next: CallState) {
    current = next;
    for (const listener of listeners) listener();
  }

  function refresh() {
    const next = read();
    if (!next || (Object.keys(next) as (keyof NativeCallState)[]).every((key) => next[key] === native?.[key])) return;
    native = next;
    const sameCall = onCall(current) && onCall(next) && current.generation === next.generation;
    publish({ ...next, panel: sameCall ? current.panel : IDLE.panel, next: sameCall ? current.next : null });
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    refresh();
    return () => listeners.delete(listener);
  }

  return { snapshot: () => current, subscribe, publish, refresh };
}
