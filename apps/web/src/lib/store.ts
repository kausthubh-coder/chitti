import { createClient } from "@chitti/core/client";
import { useEffect, useState, useSyncExternalStore } from "react";

const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;

const androidScreen =
  location.pathname.startsWith("/screen/") &&
  (new URLSearchParams(location.search).get("client") === "android" || "ReactNativeWebView" in window);
export const client = createClient({
  url: wsUrl,
  visible: () => document.visibilityState === "visible",
  timing: androidScreen ? { client: "android", appLifecycle: false } : { client: "web", openedAt: 0 },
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
