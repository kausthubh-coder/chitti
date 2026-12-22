import { hideBot, readHidden } from "@chitti/core/hidden.logic";
import type { Bot } from "@chitti/core/protocol";
import { useMemo, useSyncExternalStore } from "react";

const KEY = "chitti-sidebar-v1";
let local: string | null | undefined;
function snapshot() {
  if (local !== undefined) return local;
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY && event.key !== null) return;
    local = undefined;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useHidden() {
  const raw = useSyncExternalStore(subscribe, snapshot);
  return useMemo(() => readHidden(raw), [raw]);
}

export function setHidden(bot: Pick<Bot, "id" | "createdAt">, hide: boolean) {
  const raw = JSON.stringify({ hidden: hideBot(readHidden(snapshot()), bot, hide) });
  try {
    localStorage.setItem(KEY, raw);
    local = undefined;
  } catch {
    local = raw;
  }
  for (const listener of listeners) listener();
}
