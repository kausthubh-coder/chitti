import { type ChittiClient, type ClientSocket, createClient } from "@chitti/core/client";
import { noticeData, type RestView } from "@chitti/core/protocol";
import { randomUUID } from "expo-crypto";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { ChittiNotifications, type EnrolResult } from "../../modules/chitti-notifications";
import { notificationDeviceId } from "../features/notifications/notifications";
import { serverOrigin } from "./deviceSession.logic";
import { fetchFrom, openDeviceSocket } from "./deviceTransport";
import { enrollmentServer, savedServer, saveServer, wsUrl } from "./server";

let server = savedServer();
const onPhone = () => ChittiNotifications?.phonePull();
const visible = () => AppState.currentState === "active";
const timing = { client: "android" as const };
function needsEnrolment(base: string | null) {
  const enrollment = base && enrollmentServer(base);
  return Boolean(enrollment && !ChittiNotifications?.enrolledDevice(enrollment));
}

let connectRequired = needsEnrolment(server);

function clientFor(base: string | null): ChittiClient {
  return createClient({
    url: base && !connectRequired ? wsUrl(base) : null,
    ...(base && enrollmentServer(base)
      ? { openSocket: (url, signal) => openDeviceSocket(base, url, signal) as unknown as Promise<ClientSocket> }
      : {}),
    newId: randomUUID,
    onPhone,
    noticeDeviceId: base ? notificationDeviceId(base) : undefined,
    onNotice: (notice) => ChittiNotifications?.receiveNotice(noticeData(notice)),
    onNotices: ({ ledgerId, asOf, latest }) => ChittiNotifications?.syncNotices(ledgerId, asOf, latest.map(noticeData)),
    visible,
    timing,
  });
}

let client = clientFor(server);
if (server) ChittiNotifications?.configure(server, "chitti", enrollmentServer(server));
const listeners = new Set<() => void>();
let chatOnScreen: string | null = null;
let jobOnScreen: string | null = null;
const tellChat = () => client.onChat(chatOnScreen ?? jobOnScreen);
const readOnScreen = () => {
  const seq = client.getSnapshot().state.seq;
  if (chatOnScreen && seq > 0 && visible()) ChittiNotifications?.markRead(chatOnScreen, seq);
};
let stopReading = client.subscribe(readOnScreen);

AppState.addEventListener("change", (s) => {
  tellChat();
  if (s !== "active") return;
  if (connectRequired !== needsEnrolment(server)) resetConnection();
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

export function setJobOnScreen(botId: string | null) {
  jobOnScreen = botId;
  tellChat();
}

export const getClient = () => client;
export const getServer = () => server ?? "";
export const serverChosen = () => server !== null;

export const needsDeviceLogin = () => connectRequired;
export const needsCodeFor = (base: string) => needsEnrolment(base);
export const fetchChitti = (path: string, init?: RequestInit) => fetchFrom(getServer(), path, init);

function resetConnection() {
  client.close();
  stopReading();
  connectRequired = needsEnrolment(server);
  client = clientFor(server);
  tellChat();
  stopReading = client.subscribe(readOnScreen);
  if (connectRequired) ChittiNotifications?.clear();
  for (const listener of listeners) listener();
}

ChittiNotifications?.addListener("onDeviceRemoved", ({ server: removed }) => {
  if (server && removed === enrollmentServer(server) && !connectRequired) resetConnection();
});

export function switchServer(value: string) {
  const next = serverOrigin(value);
  if (!next) return false;
  saveServer(next);
  server = next;
  ChittiNotifications?.configure(next, "chitti", enrollmentServer(next));
  resetConnection();
  return true;
}

export const phoneWasRemoved = () => {
  const enrollment = server && enrollmentServer(server);
  return Boolean(enrollment && ChittiNotifications?.deviceRemoved(enrollment));
};

export async function enrolPhone(code: string, name: string): Promise<EnrolResult> {
  const base = server;
  const enrollment = base && enrollmentServer(base);
  if (!enrollment || !ChittiNotifications) return "unavailable";
  const result = await ChittiNotifications.enrolDevice(
    enrollment,
    code.trim(),
    name.trim().slice(0, 60) || "Android phone",
  );
  if (result === "connected" && server === base) resetConnection();
  return result;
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

const restViews: Partial<Record<string, RestView>> = {
  "/api/approvals": "approvals",
  "/api/connections": "connections",
  "/api/sign-ins": "signIns",
  "/api/usage": "usage",
  "/api/devices": "devices",
};

async function readJson<T>(request: (path: string) => Promise<Response>, path: string): Promise<T | null> {
  const response = await request(path);
  return response.ok ? (response.json() as Promise<T>) : null;
}

export function useApiResult<T>(
  path: string,
  everyMs = 30_000,
  load: (request: (path: string) => Promise<Response>, path: string) => Promise<T | null> = readJson,
) {
  const client = useClient();
  const base = getServer();
  const view = restViews[path];
  const version = useSyncExternalStore(client.subscribe, () => {
    if (!view) return 0;
    const { views, hasState } = client.getSnapshot();
    return hasState ? views[view] + 1 : 0;
  });
  const [result, setResult] = useState<{ base: string; value: T | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    void version;
    void attempt;
    if (!base) return;
    const request = new AbortController();
    const refresh = () => {
      setLoading(true);
      setFailed(false);
      return load((url) => fetchFrom(base, url, { signal: request.signal }), path)
        .then((value) => {
          if (!request.signal.aborted) setResult({ base, value });
        })
        .catch(() => {
          if (!request.signal.aborted) setFailed(true);
        })
        .finally(() => {
          if (!request.signal.aborted) setLoading(false);
        });
    };
    void refresh();
    const timer = view ? undefined : setInterval(refresh, everyMs);
    return () => {
      request.abort();
      clearInterval(timer);
    };
  }, [path, everyMs, base, view, version, load, attempt]);
  return { data: result?.base === base ? result.value : null, failed, loading, retry: () => setAttempt((n) => n + 1) };
}

export function useApi<T>(path: string, everyMs?: number) {
  return useApiResult<T>(path, everyMs).data;
}

export async function postPrivate(path: string, body: unknown, failed: string): Promise<string | null> {
  try {
    const response = await fetchChitti(path, {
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
