import type { Bot } from "@chitti/core/protocol";
import { useSyncExternalStore } from "react";
import { ChittiNotifications, type NativeCallState } from "../../../modules/chitti-notifications";
import { feel } from "../../lib/haptics";

const IDLE: NativeCallState = { phase: "idle", botId: null, callId: null, muted: false, speaker: false, error: null };

const NO_MIC =
  "Chitti needs your microphone for calls. Allow it in Settings, Apps, Chitti, Permissions, then try again.";

let current: NativeCallState = ChittiNotifications?.callState() ?? IDLE;
const listeners = new Set<() => void>();

function publish(next: NativeCallState) {
  current = next;
  for (const listener of listeners) listener();
}

ChittiNotifications?.addListener("onCallState", (next) => {
  if (next.phase !== current.phase) {
    if (next.phase === "live") feel.success();
    else if (next.error) feel.warn();
    else if (next.phase === "idle") feel.stop();
  }
  publish(next);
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

export const onCall = (s: NativeCallState) => s.phase === "connecting" || s.phase === "live";

async function mic(botId: string) {
  const result = await ChittiNotifications?.requestMicrophone().catch(() => null);
  if (result?.granted) return true;
  feel.warn();
  publish({ ...IDLE, phase: "error", botId, error: NO_MIC });
  return false;
}

export const calls = {
  async start(bot: Bot) {
    if (!ChittiNotifications || onCall(current)) return false;
    if (!(await mic(bot.id))) return false;
    feel.commit();
    ChittiNotifications.startCall(bot.id, bot.color, bot.blob);
    return true;
  },
  async answer(botId: string, callId: string) {
    if (!ChittiNotifications) return false;
    if (!(await mic(botId))) return false;
    feel.commit();
    ChittiNotifications.answerCall(botId, callId);
    return true;
  },
  end: () => ChittiNotifications?.endCall(),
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
