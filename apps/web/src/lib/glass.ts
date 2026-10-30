import { useSyncExternalStore } from "react";

export type GlassChoice = "off" | "critly" | "plain";
const KEY = "chitti-glass";
const listeners = new Set<() => void>();

export const glassChoice = (): GlassChoice => {
  const saved = localStorage.getItem(KEY);
  return saved === "critly" || saved === "plain" ? saved : "off";
};

export function applyGlass() {
  const choice = glassChoice();
  if (choice === "off") delete document.documentElement.dataset.glass;
  else document.documentElement.dataset.glass = choice;
}

export function setGlass(choice: GlassChoice) {
  if (choice === "off") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, choice);
  applyGlass();
  for (const l of listeners) l();
}

export function useGlass() {
  return useSyncExternalStore((notify) => {
    listeners.add(notify);
    return () => listeners.delete(notify);
  }, glassChoice);
}
