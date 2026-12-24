import type { AppState } from "@chitti/core/protocol";
import { listToKeep } from "@chitti/core/sync.logic";

const KEY = "chitti-list";
const build = import.meta.url;
let kept: AppState | null = null;

export function savedList(): AppState | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    kept = saved?.build === build ? saved.state : null;
  } catch {}
  return kept;
}

export function saveList(state: AppState) {
  kept = listToKeep(state, kept);
  try {
    localStorage.setItem(KEY, JSON.stringify({ build, state: kept }));
  } catch {}
}

export function forgetList() {
  kept = null;
  try {
    localStorage.removeItem(KEY);
  } catch {}
}
