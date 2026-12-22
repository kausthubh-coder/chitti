import { firstUnread } from "@chitti/core/chat.logic";
import type { Bot, BotState } from "@chitti/core/protocol";
import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";

const keyFor = (botId: string) => `chitti-read-${botId}`;
const times = new Map<string, number>();
const listeners = new Set<() => void>();
let version = 0;

export function readAt(bot: Pick<Bot, "id" | "createdAt">) {
  let at = times.get(bot.id);
  if (at === undefined) {
    at = Number(SecureStore.getItem(keyFor(bot.id)) ?? 0);
    times.set(bot.id, at);
  }
  return at >= bot.createdAt ? at : 0;
}

export function recordRead(bot: Pick<Bot, "id" | "createdAt">, at: number) {
  if (readAt(bot) < at) setReadAt(bot, at);
}

export function setReadAt(bot: Pick<Bot, "id">, at: number) {
  times.set(bot.id, at);
  SecureStore.setItem(keyFor(bot.id), String(at));
  version += 1;
  for (const listener of listeners) listener();
}

export function useReadTimes() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => version,
  );
}

export function isUnread({ bot, items }: BotState) {
  const read = readAt(bot);
  return read > 0 && (items.at(-1)?.at ?? 0) > read && firstUnread(items, read) !== null;
}
