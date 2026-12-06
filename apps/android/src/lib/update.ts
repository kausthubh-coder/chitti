import type { UpdatePhase } from "@chitti/core/update.logic";
import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { ChittiNotifications } from "../../modules/chitti-notifications";
import { fetchChitti, getServer } from "./store";

type Release = { version: string; versionCode: number; bytes: number; sha256: string; url: string };
export type UpdateState = {
  current: number;
  available: Release | null;
  phase: UpdatePhase;
  received: number;
};

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
let state: UpdateState = {
  current: ChittiNotifications?.versionCode() ?? 0,
  available: null,
  phase: "idle",
  received: 0,
};
let lastCheck = 0;
const listeners = new Set<() => void>();
const set = (next: Partial<UpdateState>) => {
  state = { ...state, ...next };
  for (const l of listeners) l();
};

ChittiNotifications?.addListener("onUpdateProgress", ({ received }) => {
  if (state.phase === "downloading") set({ received });
});
ChittiNotifications?.addListener("onUpdateStatus", ({ status }) => {
  if (status === "prompt" || status === "needs-prompt") set({ phase: "confirm" });
  else if (status === "cancelled") set({ phase: "cancelled" });
  else if (status === "failed") set({ phase: "install-failed" });
});

export async function downloadUpdate() {
  const release = state.available;
  if (!release || !ChittiNotifications || state.phase === "downloading") return;
  set({ phase: "downloading", received: 0 });
  const result = await ChittiNotifications.downloadUpdate(`${getServer()}${release.url}`, release.sha256).catch(
    () => "download-failed" as const,
  );
  if (state.available?.sha256 !== release.sha256) return;
  set({ phase: result === "ready" ? "ready" : "download-failed" });
}

export async function checkForUpdate(force = false) {
  if (!ChittiNotifications || (!force && Date.now() - lastCheck < CHECK_EVERY_MS)) return;
  if (state.phase === "downloading" || state.phase === "installing" || state.phase === "confirm") return;
  lastCheck = Date.now();
  set({ phase: "checking" });
  try {
    const response = await fetchChitti("/api/android/latest");
    if (!response.ok) throw new Error("Couldn't check for updates.");
    const release = (await response.json()) as Release | null;
    const newer = release && release.versionCode > state.current ? release : null;
    set({ available: newer, phase: newer ? "idle" : "up-to-date" });
    if (newer) await downloadUpdate();
  } catch {
    set({ phase: state.available ? "download-failed" : "check-failed" });
  }
}

export async function installUpdate() {
  const release = state.available;
  if (!release || !ChittiNotifications) return;
  set({ phase: "installing" });
  const result = await ChittiNotifications.installUpdate(release.sha256).catch(() => "no-context" as const);
  if (result === "started") return;
  if (result === "needs-permission") set({ phase: "needs-permission" });
  else if (result === "not-downloaded") await downloadUpdate();
  else set({ phase: "install-failed" });
}

export async function updateAction(action: "download" | "install" | "prompt" | null) {
  if (action === "download") await downloadUpdate();
  else if (action === "install") await installUpdate();
  else if (action === "prompt" && !ChittiNotifications?.showUpdatePrompt()) await installUpdate();
}

export function useUpdate() {
  useEffect(() => {
    checkForUpdate();
    const sub = AppState.addEventListener("change", (s) => {
      if (s !== "active") return;
      if (state.phase === "download-failed") downloadUpdate();
      else checkForUpdate();
    });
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
