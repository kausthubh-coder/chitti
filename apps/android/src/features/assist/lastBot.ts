import * as SecureStore from "expo-secure-store";
import { currentMac } from "../../lib/store";

const LAST_BOT = "chitti-assistant-last-bot";

export function rememberAssistantBot(botId: string) {
  SecureStore.setItem(LAST_BOT, `${currentMac()}\n${botId}`);
}

export function lastAssistantBot() {
  const [server, botId] = SecureStore.getItem(LAST_BOT)?.split("\n") ?? [];
  return server === currentMac() ? botId : undefined;
}
