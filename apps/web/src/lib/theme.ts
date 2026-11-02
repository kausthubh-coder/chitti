import { useSyncExternalStore } from "react";

export type ThemeChoice = "light" | "dark" | "system";
const KEY = "chitti-theme";
const listeners = new Set<() => void>();
const dark = matchMedia("(prefers-color-scheme: dark)");

export const resolvedDark = () => document.documentElement.dataset.theme === "dark";

export const themeChoice = (): ThemeChoice => (localStorage.getItem(KEY) as ThemeChoice | null) ?? "light";

export function applyTheme() {
  const choice = themeChoice();
  const resolved = choice === "system" ? (dark.matches ? "dark" : "light") : choice;
  document.documentElement.dataset.theme = resolved;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", resolved === "dark" ? "#141210" : "#ffffff");
}

export function setTheme(choice: ThemeChoice) {
  localStorage.setItem(KEY, choice);
  applyTheme();
  for (const l of listeners) l();
}

dark.addEventListener("change", applyTheme);

export function useTheme() {
  return useSyncExternalStore((notify) => {
    listeners.add(notify);
    return () => listeners.delete(notify);
  }, themeChoice);
}
