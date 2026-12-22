import type { Bot } from "@chitti/core/protocol";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { feel } from "../../lib/haptics";
import { createCallStore, IDLE, onCall } from "./callStore.logic";

export { type CallState, onCall } from "./callStore.logic";

type CallOpenOptions = { animateOpen?: boolean };

const NO_MIC =
  "Chitti needs your microphone for calls. Allow it in Settings, Apps, Chitti, Permissions, then try again.";

const { snapshot, subscribe, refresh, publish } = createCallStore(() => ChittiNotifications?.callState());

ChittiNotifications?.addListener("onCallState", () => {
  const previous = snapshot();
  refresh();
  const next = snapshot();
  if (next.phase === previous.phase || next.assistant || previous.assistant || previous.reconnecting) return;
  if (next.phase === "live") feel.success();
  else if (next.error) feel.warn();
  else if (next.phase === "idle") feel.stop();
});

AppState.addEventListener("change", (state) => {
  if (state === "active") refresh();
});

export function useCall() {
  return useSyncExternalStore(subscribe, snapshot);
}

async function mic(botId: string) {
  const result = await ChittiNotifications?.requestMicrophone().catch(() => null);
  if (result?.granted) return true;
  refresh();
  if (onCall(snapshot())) return false;
  feel.warn();
  publish({ ...IDLE, phase: "error", botId, error: NO_MIC });
  return false;
}

export const calls = {
  async start(bot: Bot, { animateOpen = true }: CallOpenOptions = {}) {
    if (!ChittiNotifications || onCall(snapshot())) return false;
    if (!(await mic(bot.id))) return false;
    refresh();
    if (onCall(snapshot())) return false;
    feel.commit();
    publish({ ...snapshot(), full: true, animateOpen });
    return ChittiNotifications.startCall(bot.id, bot.color, bot.blob) != null;
  },
  async answer(botId: string, callId: string) {
    if (!ChittiNotifications) return false;
    if (!(await mic(botId))) return false;
    feel.commit();
    publish({ ...snapshot(), full: true, animateOpen: true });
    ChittiNotifications.answerCall(botId, callId);
    return true;
  },
  end: (generation: number) => ChittiNotifications?.endCall(generation),
  resume: (generation: number) => ChittiNotifications?.resumeCallAudio(generation),
  show: (full: boolean, { animateOpen = true }: CallOpenOptions = {}) => {
    const current = snapshot();
    if (current.full !== full || current.animateOpen !== animateOpen) publish({ ...current, full, animateOpen });
  },
  dismiss: () => {
    if (snapshot().phase === "error") publish(IDLE);
  },
  interrupt: (generation: number) => {
    feel.toggle();
    ChittiNotifications?.interruptCall(generation);
  },
  mute: (generation: number, muted: boolean) => {
    feel.toggle();
    ChittiNotifications?.setCallMuted(generation, muted);
  },
  speaker: (generation: number, speaker: boolean) => {
    feel.toggle();
    ChittiNotifications?.setCallSpeaker(generation, speaker);
  },
};
