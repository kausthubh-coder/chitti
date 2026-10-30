import { useSyncExternalStore } from "react";

const KEY = "chitti-glass";
const listeners = new Set<() => void>();

export const bubbleGlassOn = () => localStorage.getItem(KEY) === "bubble";

export function applyGlass() {
  if (bubbleGlassOn()) document.documentElement.dataset.glass = "bubble";
  else delete document.documentElement.dataset.glass;
}

export function setBubbleGlass(on: boolean) {
  if (on) localStorage.setItem(KEY, "bubble");
  else localStorage.removeItem(KEY);
  applyGlass();
  for (const l of listeners) l();
}

export function useBubbleGlass() {
  return useSyncExternalStore((notify) => {
    listeners.add(notify);
    return () => listeners.delete(notify);
  }, bubbleGlassOn);
}
