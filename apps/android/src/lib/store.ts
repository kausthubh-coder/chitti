import { type ChittiClient, createClient } from "@chitti/core/client";
import { randomUUID } from "expo-crypto";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { ChittiNotifications } from "../../modules/chitti-notifications";
import { savedServer, wsUrl } from "./server";

let server = savedServer();
const onPhone = () => ChittiNotifications?.phonePull();
const onNotify = (data: Record<string, string>) => ChittiNotifications?.showMessage(data);
const visible = () => AppState.currentState === "active";
const timing = { client: "android" as const };
let client: ChittiClient = createClient({
  url: server ? wsUrl(server) : null,
  newId: randomUUID,
  onPhone,
  onNotify,
  visible,
  timing,
});
const listeners = new Set<() => void>();
let chatOnScreen: string | null = null;
const tellChat = () => client.onChat(chatOnScreen);
const readOnScreen = () => {
  const seq = client.getSnapshot().state.seq;
  if (chatOnScreen && seq > 0 && visible()) ChittiNotifications?.markRead(chatOnScreen, seq);
};
let stopReading = client.subscribe(readOnScreen);

AppState.addEventListener("change", (s) => {
  tellChat();
  if (s !== "active") return;
  readOnScreen();
  client.reconnectNow(true);
  ChittiNotifications?.phonePull();
});

export function setChatOnScreen(botId: string | null) {
  chatOnScreen = botId;
  ChittiNotifications?.setBotOnScreen(botId);
  tellChat();
  readOnScreen();
}

export const getClient = () => client;
export const getServer = () => server ?? "";
export const serverChosen = () => server !== null;

export function switchServer(next: string) {
  client.close();
  server = next.replace(/\/$/, "");
  stopReading();
  client = createClient({ url: wsUrl(server), newId: randomUUID, onPhone, onNotify, visible, timing });
  stopReading = client.subscribe(readOnScreen);
  tellChat();
  for (const l of listeners) l();
}

export function useClient() {
  return useSyncExternalStore(
    (n) => {
      listeners.add(n);
      return () => listeners.delete(n);
    },
    () => client,
  );
}

export function useChitti() {
  const c = useClient();
  return useSyncExternalStore(c.subscribe, c.getSnapshot);
}

export function useNow(everyMs = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

let apiVersion = 0;
const apiListeners = new Set<() => void>();

export function refreshApi() {
  apiVersion++;
  for (const l of apiListeners) l();
}

export function useApi<T>(path: string, everyMs = 30_000) {
  const [data, setData] = useState<T | null>(null);
  useClient();
  const base = getServer();
  const version = useSyncExternalStore(
    (n) => {
      apiListeners.add(n);
      return () => apiListeners.delete(n);
    },
    () => apiVersion,
  );
  useEffect(() => {
    void version;
    let alive = true;
    const load = () =>
      fetch(`${base}${path}`)
        .then((r) => r.json())
        .then((d: T) => alive && setData(d))
        .catch(() => {});
    load();
    const t = setInterval(load, everyMs);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [path, everyMs, base, version]);
  return data;
}

export async function postPrivate(path: string, body: unknown, failed: string): Promise<string | null> {
  try {
    const response = await fetch(`${getServer()}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    const result = (await response.json()) as { ok: boolean; error?: string };
    return result.ok ? null : (result.error ?? failed);
  } catch {
    return "Couldn't reach Chitti. Try again.";
  }
}
