import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { ChittiNotifications } from "../../modules/chitti-notifications";
import { getServer } from "./store";

type Release = { version: string; versionCode: number; bytes: number; sha256: string; url: string };
export type UpdateState = {
  current: number;
  available: Release | null;
  phase: "idle" | "checking" | "downloading" | "installing" | "needs-permission" | "failed" | "up-to-date";
};

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
let state: UpdateState = { current: ChittiNotifications?.versionCode() ?? 0, available: null, phase: "idle" };
let lastCheck = 0;
const listeners = new Set<() => void>();
const set = (next: Partial<UpdateState>) => {
  state = { ...state, ...next };
  for (const l of listeners) l();
};

export async function checkForUpdate(force = false) {
  if (!ChittiNotifications || (!force && Date.now() - lastCheck < CHECK_EVERY_MS)) return;
  lastCheck = Date.now();
  set({ phase: "checking" });
  try {
    const release = (await (await fetch(`${getServer()}/api/android/latest`)).json()) as Release | null;
    const newer = release && release.versionCode > state.current ? release : null;
    set({ available: newer, phase: newer ? "idle" : "up-to-date" });
  } catch {
    set({ phase: "failed" });
  }
}

export async function installUpdate() {
  const release = state.available;
  if (!release || !ChittiNotifications) return;
  set({ phase: "downloading" });
  const result = await ChittiNotifications.installUpdate(`${getServer()}${release.url}`, release.sha256).catch(
    () => "download-failed" as const,
  );
  set({ phase: result === "started" ? "installing" : result === "needs-permission" ? "needs-permission" : "failed" });
}

export function useUpdate() {
  useEffect(() => {
    checkForUpdate();
    const sub = AppState.addEventListener("change", (s) => s === "active" && checkForUpdate());
    return () => sub.remove();
  }, []);
  return useSyncExternalStore(
    (n) => {
      listeners.add(n);
      return () => listeners.delete(n);
    },
    () => state,
  );
}
