import { createClient } from "@chitti/core/client";
import { DEVICE_REMOVED_CODE, DEVICE_SIGN_IN_PATH } from "@chitti/core/protocol";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createDelivery } from "../features/chat/delivery";

const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

const androidScreen =
  location.pathname.startsWith("/screen/") &&
  (new URLSearchParams(location.search).get("client") === "android" || "ReactNativeWebView" in window);
function signInAgain(removed: boolean) {
  delivery.reset();
  const query = new URLSearchParams({ next: location.pathname + location.search });
  if (removed) query.set("removed", "1");
  location.replace(`${DEVICE_SIGN_IN_PATH}?${query}`);
}

function checkDeviceSession() {
  void fetch("/api/me", { cache: "no-store" })
    .then((response) => {
      if (response.status === 401) signInAgain(false);
    })
    .catch(() => {});
}

export const client = createClient({
  url: wsUrl,
  onSynced() {
    void delivery.connect();
  },
  onSocketClose(code) {
    delivery.disconnect();
    if (code === DEVICE_REMOVED_CODE) signInAgain(true);
    else if (code === 1006 || code === 4401) checkDeviceSession();
  },
  visible: () => document.visibilityState === "visible",
  timing: androidScreen ? { client: "android", appLifecycle: false } : { client: "web", openedAt: 0 },
});

export const delivery = createDelivery(client, () => signInAgain(false));

window.addEventListener("pageshow", (event) => {
  if (event.persisted) {
    delivery.disconnect();
    if (client.getSnapshot().status === "online") void delivery.connect();
    else checkDeviceSession();
  }
});
addEventListener("online", () => client.reconnectNow());
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") client.reconnectNow(true);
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
