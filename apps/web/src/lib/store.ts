import { createClient } from "@chitti/core/client";
import { DEVICE_REMOVED_CODE, DEVICE_SIGN_IN_PATH } from "@chitti/core/protocol";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createDelivery } from "../features/chat/delivery";
import { hearVoice } from "../features/chat/hearVoice";
import { sendFile } from "../features/chat/sendFile";
import { forgetList, savedList, savedListKey, saveList } from "./savedList";

const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

const androidScreen =
  location.pathname.startsWith("/screen/") &&
  (new URLSearchParams(location.search).get("client") === "android" || "ReactNativeWebView" in window);
let signedOut = false;
function signInAgain(removed: boolean) {
  if (signedOut) return;
  signedOut = true;
  delivery.reset();
  forgetList();
  const query = new URLSearchParams({ next: location.pathname + location.search });
  if (removed) query.set("removed", "1");
  location.replace(`${DEVICE_SIGN_IN_PATH}?${query}`);
}

async function checkDeviceSession() {
  const response = await fetch("/api/me", { cache: "no-store" }).catch(() => null);
  if (response?.status === 401) signInAgain(false);
  return response;
}

export const NOTICES_CAME = "chitti-notices";

const FAST_RETRIES = 60;

export const client = createClient({
  url: wsUrl,
  saved: androidScreen ? null : savedList(),
  retryMs: (attempt) => Math.min(attempt < FAST_RETRIES ? 1_000 : 5_000, 400 * 2 ** attempt),
  onSynced() {
    void delivery.connect();
  },
  onSocketClose(code) {
    delivery.disconnect();
    if (code === DEVICE_REMOVED_CODE) signInAgain(true);
  },
  async whyOffline() {
    if (!navigator.onLine) return "no-internet";
    const response = await checkDeviceSession();
    return response?.headers.get("x-chitti-mac") === "unreachable" ? "mac-off" : null;
  },
  ...(androidScreen
    ? {}
    : { onNotices: (notices) => dispatchEvent(new CustomEvent(NOTICES_CAME, { detail: notices })) }),
  visible: () => document.visibilityState === "visible",
  timing: androidScreen ? { client: "android", appLifecycle: false } : { client: "web", openedAt: 0 },
});

export const delivery = createDelivery(client, () => signInAgain(false), {
  upload: (botId, file, onSent) => sendFile(botId, file.name, file, onSent),
  hear: hearVoice,
});

addEventListener("beforeunload", (event) => {
  if (delivery.read().rows.some(({ recording }) => recording)) event.preventDefault();
});

window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    delivery.disconnect();
    if (client.getSnapshot().status === "online") void delivery.connect();
    else void checkDeviceSession();
  }
});
addEventListener("online", () => client.reconnectNow());
window.addEventListener("storage", (event) => {
  if (event.key === savedListKey && event.newValue === null && event.storageArea === localStorage) signInAgain(false);
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") return client.reconnectNow(true);
  const { state, hasState } = client.getSnapshot();
  if (hasState && !signedOut && !androidScreen) saveList(state);
});

export function useChitti() {
  return useSyncExternalStore(client.subscribe, client.getSnapshot);
}

export function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  return now;
}

export function useMedia(query: string) {
  return useSyncExternalStore(
    (notify) => {
      const m = matchMedia(query);
      m.addEventListener("change", notify);
      return () => m.removeEventListener("change", notify);
    },
    () => matchMedia(query).matches,
  );
}
