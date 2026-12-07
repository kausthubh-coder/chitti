import { router, useRootNavigationState } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useEffect } from "react";
import { AppState } from "react-native";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { getClient, getServer, useChitti } from "../../lib/store";
import { calls, onCall } from "./callStore";

const LAST_BOT = "chitti-assistant-last-bot";

export function rememberAssistantBot(botId: string) {
  SecureStore.setItem(LAST_BOT, `${getServer()}\n${botId}`);
}

export function AssistantCall({ needsLogin }: { needsLogin: boolean }) {
  const { hasState, status } = useChitti();
  const canRoute = hasState || status === "offline" || !getServer();
  const navigationReady = Boolean(useRootNavigationState()?.key);

  useEffect(() => {
    const native = ChittiNotifications;
    if (!native || (!needsLogin && (!navigationReady || !canRoute))) return;
    const check = () => {
      if (AppState.currentState !== "active" || !native.takeAssistRequest() || needsLogin) return;
      const [server, lastBot] = SecureStore.getItem(LAST_BOT)?.split("\n") ?? [];
      const botId = server === getServer() ? lastBot : undefined;
      const { state } = getClient().getSnapshot();
      const call = native.callState();
      const activeBot = onCall(call) && call.botId ? state.bots[call.botId]?.bot : undefined;
      const bot = activeBot ?? (botId ? state.bots[botId]?.bot : undefined);
      if (!bot) {
        router.navigate("/");
        return;
      }
      router.navigate(`/b/${bot.id}`);
      if (activeBot) calls.show(true, { animateOpen: false });
      else void calls.start(bot, { animateOpen: false });
    };
    const app = AppState.addEventListener("change", check);
    const assist = native.addListener("onAssist", check);
    check();
    return () => {
      app.remove();
      assist.remove();
    };
  }, [canRoute, navigationReady, needsLogin]);
  return null;
}
