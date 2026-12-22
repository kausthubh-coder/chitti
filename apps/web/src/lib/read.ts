import { isUnread } from "@chitti/core/chat.logic";
import { useEffect } from "react";
import { useHidden } from "../features/chats/hidden";
import { botKey } from "../features/chats/hidden.logic";
import type { useOrderedBots } from "./bots";

const AWAY_AFTER_MS = 5 * 60_000;
const returned = new Set<() => void>();
let usedAt = Date.now();

export const atScreen = () => document.visibilityState === "visible" && Date.now() - usedAt < AWAY_AFTER_MS;

function used(wasAway: boolean) {
  usedAt = Date.now();
  if (wasAway) for (const listener of returned) listener();
}

for (const type of ["pointermove", "pointerdown", "keydown", "wheel"])
  window.addEventListener(type, () => used(!atScreen()), { capture: true, passive: true });
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && used(true));

export function onReturn(listener: () => void) {
  returned.add(listener);
  return () => {
    returned.delete(listener);
  };
}

let writing = Promise.resolve();

export function useChatBadge(bots: ReturnType<typeof useOrderedBots>, ready: boolean) {
  const hidden = useHidden();
  const count = bots.filter(
    ({ state, status }) => status === "need" || (!hidden.includes(botKey(state.bot)) && isUnread(state)),
  ).length;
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
