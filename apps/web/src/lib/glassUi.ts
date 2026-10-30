import { useSyncExternalStore } from "react";

const KEY = "chitti-glass-ui";
const listeners = new Set<() => void>();

export const glassUiOn = () => localStorage.getItem(KEY) === "on";

export function applyGlassUi() {
  if (glassUiOn()) document.documentElement.dataset.glass = "bubble";
  else delete document.documentElement.dataset.glass;
}

export function setGlassUi(on: boolean) {
  if (on) localStorage.setItem(KEY, "on");
  else localStorage.removeItem(KEY);
  applyGlassUi();
  for (const l of listeners) l();
}

export function useGlassUi() {
  return useSyncExternalStore((notify) => {
    listeners.add(notify);
    return () => listeners.delete(notify);
  }, glassUiOn);
}
