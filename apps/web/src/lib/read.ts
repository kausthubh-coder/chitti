import { firstUnread } from "@chitti/core/chat.logic";
import type { Bot } from "@chitti/core/protocol";
import { useEffect, useSyncExternalStore } from "react";
import { useSidebarPreferences } from "../features/sidebar/preferences";
import { botKey } from "../features/sidebar/preferences.logic";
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
  if (readAt(bot) >= at) return;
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

let writing = Promise.resolve();

export function useChatBadge(bots: ReturnType<typeof useOrderedBots>, ready: boolean) {
  const { hidden } = useSidebarPreferences();
  const count = useSyncExternalStore(
    listen,
    () =>
      bots.filter(({ state, status }) => {
        if (status === "need") return true;
        if (hidden.includes(botKey(state.bot))) return false;
        const read = readAt(state.bot);
        return read && (state.items.at(-1)?.at ?? 0) > read && firstUnread(state.items, read);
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
