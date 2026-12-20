import { useMemo, useSyncExternalStore } from "react";
import { type Preferences, readPreferences } from "./preferences.logic";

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

export function useSidebarPreferences() {
  const raw = useSyncExternalStore(subscribe, snapshot);
  return useMemo(() => readPreferences(raw), [raw]);
}

export function saveSidebar(next: (latest: Preferences) => Preferences) {
  const prefs = readPreferences(snapshot());
  const result = next(prefs);
  if (result === prefs) return;
  const raw = JSON.stringify(result);
  try {
    localStorage.setItem(KEY, raw);
    local = undefined;
  } catch {
    local = raw;
  }
  for (const listener of listeners) listener();
}
