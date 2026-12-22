import type { NativeCallState } from "../../../modules/chitti-notifications";

export type CallState = NativeCallState & { full: boolean; animateOpen: boolean };

export const IDLE: CallState = {
  phase: "idle",
  botId: null,
  callId: null,
  muted: false,
  speaker: false,
  error: null,
  assistant: false,
  generation: 0,
  ongoing: false,
  voice: "listening",
  activity: null,
  heard: null,
  saying: null,
  running: null,
  notice: null,
  full: true,
  animateOpen: true,
};

export function onCall(s: NativeCallState) {
  return (s.phase === "connecting" || s.phase === "live") && (!s.assistant || s.ongoing);
}

export function createCallStore(read: () => NativeCallState | undefined) {
  const listeners = new Set<() => void>();
  let native = read();
  let current = { ...IDLE, ...native };

  function publish(next: CallState) {
    current = next;
    for (const listener of listeners) listener();
  }

  function refresh() {
    const next = read();
    if (!next || (Object.keys(next) as (keyof NativeCallState)[]).every((key) => next[key] === native?.[key])) return;
    native = next;
    const sameCall = onCall(current) && onCall(next) && current.generation === next.generation;
    publish({
      ...next,
      full: sameCall ? current.full : true,
      animateOpen: onCall(next) && (sameCall || !onCall(current)) ? current.animateOpen : true,
    });
  }

  function subscribe(listener: () => void) {
    listeners.add(listener);
    refresh();
    return () => listeners.delete(listener);
  }

  return { snapshot: () => current, subscribe, publish, refresh };
}
