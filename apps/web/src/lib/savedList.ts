import type { AppState } from "@chitti/core/protocol";
import { listToKeep } from "@chitti/core/sync.logic";

export const savedListKey = "chitti-list";
const build = import.meta.url;
let kept: AppState | null = null;

export function savedList(): AppState | null {
  try {
    const saved = JSON.parse(localStorage.getItem(savedListKey) ?? "null");
    kept = saved?.build === build ? saved.state : null;
  } catch {}
  return kept;
}

export function saveList(state: AppState) {
  kept = listToKeep(state, kept);
  try {
    localStorage.setItem(savedListKey, JSON.stringify({ build, state: kept }));
  } catch {}
}

export function forgetList() {
  kept = null;
  try {
    localStorage.removeItem(savedListKey);
  } catch {}
}
