import { savedBubbles } from "@chitti/core/glass.logic";
import { useSyncExternalStore } from "react";

const KEY = "chitti-glass";
const listeners = new Set<() => void>();

export const bubblesOn = () => savedBubbles(localStorage.getItem(KEY));

export function applyGlass() {
  document.documentElement.dataset.surfaces = bubblesOn() ? "bubble" : "solid";
}

export function setBubbles(on: boolean) {
  if (on) localStorage.setItem(KEY, "bubble");
  else localStorage.removeItem(KEY);
  applyGlass();
  for (const l of listeners) l();
}

export function useBubbles() {
  return useSyncExternalStore((notify) => {
    listeners.add(notify);
    return () => listeners.delete(notify);
  }, bubblesOn);
}
