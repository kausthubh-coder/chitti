import type { Bot } from "@chitti/core/protocol";
import { useSyncExternalStore } from "react";
import { ChittiNotifications, type NativeCallState } from "../../../modules/chitti-notifications";
import { feel } from "../../lib/haptics";

export type CallState = NativeCallState & { full: boolean; animateOpen: boolean };
type CallOpenOptions = { animateOpen?: boolean };

const IDLE: CallState = {
  phase: "idle",
  botId: null,
  callId: null,
  muted: false,
  speaker: false,
  error: null,
  assistant: false,
  full: true,
  animateOpen: true,
};

const NO_MIC =
  "Chitti needs your microphone for calls. Allow it in Settings, Apps, Chitti, Permissions, then try again.";

let current: CallState = { ...IDLE, ...ChittiNotifications?.callState() };
const listeners = new Set<() => void>();

function publish(next: CallState) {
  current = next;
  for (const listener of listeners) listener();
}

ChittiNotifications?.addListener("onCallState", (next) => {
  if (next.phase !== current.phase && !next.assistant) {
    if (next.phase === "live") feel.success();
    else if (next.error) feel.warn();
    else if (next.phase === "idle") feel.stop();
  }
  publish({
    ...next,
    full: onCall(current) && onCall(next) ? current.full : true,
    animateOpen: onCall(next) ? current.animateOpen : true,
  });
});

export function useCall() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
  );
}

export function onCall(s: NativeCallState) {
  return (s.phase === "connecting" || s.phase === "live") && !s.assistant;
}

async function mic(botId: string) {
  const result = await ChittiNotifications?.requestMicrophone().catch(() => null);
  if (result?.granted) return true;
  feel.warn();
  publish({ ...IDLE, phase: "error", botId, error: NO_MIC });
  return false;
}

export const calls = {
  async start(bot: Bot, { animateOpen = true }: CallOpenOptions = {}) {
    if (!ChittiNotifications || onCall(current)) return false;
    if (!(await mic(bot.id))) return false;
    feel.commit();
    publish({ ...current, full: true, animateOpen });
    ChittiNotifications.startCall(bot.id, bot.color, bot.blob);
    return true;
  },
  async answer(botId: string, callId: string) {
    if (!ChittiNotifications) return false;
    if (!(await mic(botId))) return false;
    feel.commit();
    publish({ ...current, full: true, animateOpen: true });
    ChittiNotifications.answerCall(botId, callId);
    return true;
  },
  end: () => ChittiNotifications?.endCall(),
  resume: () => ChittiNotifications?.resumeCallAudio(),
  show: (full: boolean, { animateOpen = true }: CallOpenOptions = {}) => {
    if (current.full !== full || current.animateOpen !== animateOpen) publish({ ...current, full, animateOpen });
  },
  dismiss: () => {
    if (current.phase === "error") publish(IDLE);
  },
  mute: (muted: boolean) => {
    feel.toggle();
    ChittiNotifications?.setCallMuted(muted);
  },
  speaker: (speaker: boolean) => {
    feel.toggle();
    ChittiNotifications?.setCallSpeaker(speaker);
  },
};
