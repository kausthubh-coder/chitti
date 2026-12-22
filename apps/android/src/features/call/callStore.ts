import { noticeFace } from "@chitti/core/notices.logic";
import type { Bot } from "@chitti/core/protocol";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { feel } from "../../lib/haptics";
import { type CallPanel, createCallStore, IDLE, onCall } from "./callStore.logic";

export { type CallPanel, onCall } from "./callStore.logic";

const NO_MIC = "Chitti needs your microphone for calls.";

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
  async start(bot: Bot) {
    const now = snapshot();
    if (!ChittiNotifications) return false;
    if (onCall(now)) {
      if (now.botId !== bot.id) publish({ ...now, next: { bot, callId: null } });
      return false;
    }
    if (!(await mic(bot.id))) return false;
    refresh();
    if (onCall(snapshot())) return false;
    feel.commit();
    return ChittiNotifications.startCall(bot.id, JSON.stringify(noticeFace(bot, "calling"))) != null;
  },
  async answer(bot: Bot, callId: string) {
    if (!ChittiNotifications) return false;
    if (onCall(snapshot())) {
      publish({ ...snapshot(), next: { bot, callId } });
      return false;
    }
    if (!(await mic(bot.id))) return false;
    feel.commit();
    ChittiNotifications.answerCall(bot.id, callId);
    return true;
  },
  takeNext() {
    const { next, generation } = snapshot();
    if (!next) return;
    ChittiNotifications?.endCall(generation);
    refresh();
    if (next.callId) void calls.answer(next.bot, next.callId);
    else void calls.start(next.bot);
  },
  keepCall: () => publish({ ...snapshot(), next: null }),
  end: (generation: number) => ChittiNotifications?.endCall(generation),
  resume: (generation: number) => {
    feel.commit();
    ChittiNotifications?.resumeCall(generation);
  },
  show: (panel: CallPanel) => {
    if (snapshot().panel !== panel) publish({ ...snapshot(), panel });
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
  sound: (generation: number, id: string) => {
    feel.toggle();
    ChittiNotifications?.setCallSound(generation, id);
  },
};
