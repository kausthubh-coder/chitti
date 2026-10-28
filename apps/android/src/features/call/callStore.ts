import type { Bot } from "@chitti/core/protocol";
import { useSyncExternalStore } from "react";
import { ChittiNotifications, type NativeCallState } from "../../../modules/chitti-notifications";
import { feel } from "../../lib/haptics";

const IDLE: NativeCallState = { phase: "idle", botId: null, callId: null, muted: false, speaker: false, error: null };

let current: NativeCallState = ChittiNotifications?.callState() ?? IDLE;
const listeners = new Set<() => void>();

ChittiNotifications?.addListener("onCallState", (next) => {
  if (next.phase !== current.phase) {
    if (next.phase === "live") feel.success();
    else if (next.error) feel.warn();
    else if (next.phase === "idle") feel.stop();
  }
  current = next;
  for (const listener of listeners) listener();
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

async function mic() {
  const result = await ChittiNotifications?.requestMicrophone().catch(() => null);
  return result?.granted === true;
}

export const calls = {
  async start(bot: Bot) {
    if (!ChittiNotifications || onCall(current)) return false;
    if (!(await mic())) return false;
    feel.commit();
    ChittiNotifications.startCall(bot.id, bot.color, bot.blob);
    return true;
  },
  async answer(botId: string, callId: string) {
    if (!ChittiNotifications) return false;
    if (!(await mic())) return false;
    feel.commit();
    ChittiNotifications.answerCall(botId, callId);
    return true;
  },
  end: () => ChittiNotifications?.endCall(),
  mute: (muted: boolean) => {
    feel.toggle();
    ChittiNotifications?.setCallMuted(muted);
  },
  speaker: (speaker: boolean) => {
    feel.toggle();
    ChittiNotifications?.setCallSpeaker(speaker);
  },
};
