import { firstUnread } from "@chitti/core/chat.logic";
import type { Bot, BotState } from "@chitti/core/protocol";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useHidden } from "../features/chats/hidden";
import { botKey } from "../features/chats/hidden.logic";
import type { useOrderedBots } from "./bots";

const prefix = "chitti-read:";
const changed = "chitti-chat-read";
const temporary = new Map<string, number>();

export function readAt(bot: Bot) {
  let time = temporary.get(bot.id);
  if (time === undefined) {
    try {
      time = Number(localStorage.getItem(prefix + bot.id));
    } catch {
      return 0;
    }
  }
  return Number.isFinite(time) && time >= bot.createdAt ? time : 0;
}

export function recordRead(bot: Bot, at: number) {
  if (readAt(bot) < at) setReadAt(bot, at);
}

export function setReadAt(bot: Bot, at: number) {
  try {
    localStorage.setItem(prefix + bot.id, String(at));
    temporary.delete(bot.id);
  } catch {
    temporary.set(bot.id, at);
  }
  dispatchEvent(new Event(changed));
}

function listen(onChange: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(prefix)) onChange();
  };
  window.addEventListener(changed, onChange);
  window.addEventListener("storage", storage);
  window.addEventListener("pageshow", onChange);
  return () => {
    window.removeEventListener(changed, onChange);
    window.removeEventListener("storage", storage);
    window.removeEventListener("pageshow", onChange);
  };
}

function hasUnread(state: BotState) {
  const read = readAt(state.bot);
  return read > 0 && (state.items.at(-1)?.at ?? 0) > read && firstUnread(state.items, read) !== null;
}

export function useUnreadChats(bots: ReturnType<typeof useOrderedBots>) {
  const ids = useSyncExternalStore(listen, () =>
    bots
      .filter(({ state }) => hasUnread(state))
      .map(({ id }) => id)
      .join(" "),
  );
  return useMemo(() => new Set(ids.split(" ")), [ids]);
}

let writing = Promise.resolve();

export function useChatBadge(bots: ReturnType<typeof useOrderedBots>, ready: boolean) {
  const hidden = useHidden();
  const count = useSyncExternalStore(
    listen,
    () =>
      bots.filter(({ state, status }) => {
        if (status === "need") return true;
        if (hidden.includes(botKey(state.bot))) return false;
        return hasUnread(state);
      }).length,
  );
  useEffect(() => {
    if (!ready) return;
    document.title = count ? `(${count}) Chitti` : "Chitti";
    if (!navigator.setAppBadge || !navigator.clearAppBadge) return;
    let active = true;
    const sync = () => {
      writing = writing
        .then(async () => {
          if (!active) return;
          if (count) await navigator.setAppBadge(count);
          else await navigator.clearAppBadge();
        })
        .catch(() => {});
    };
    sync();
    window.addEventListener("pageshow", sync);
    return () => {
      active = false;
      window.removeEventListener("pageshow", sync);
    };
  }, [count, ready]);
}
