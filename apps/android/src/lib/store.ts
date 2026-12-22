import { type ChittiClient, type ClientSocket, createClient } from "@chitti/core/client";
import { AndroidDevicePairing, DeviceConnection, type DeviceRoute, type RestView } from "@chitti/core/protocol";
import NetInfo from "@react-native-community/netinfo";
import { randomUUID } from "expo-crypto";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import appConfig from "../../app.json";
import { ChittiNotifications, type EnrolResult, type PairingResult } from "../../modules/chitti-notifications";
import { serverOrigin } from "./deviceSession.logic";
import { fetchFrom, openDeviceSocket } from "./deviceTransport";
import { pickRoute, type RouteReach, routeSwitch } from "./routePicker.logic";
import { forgetList, savedList, saveList } from "./savedList";
import {
  automaticRoute,
  enrollmentServer,
  saveAutomaticRoute,
  savedRouteSwitch,
  savedServer,
  saveRouteSwitch,
  saveServer,
  wsUrl,
} from "./server";

const { publicServer, tailscaleServer } = appConfig.expo.extra;
const routeServers = { tailscale: tailscaleServer, cloudflare: publicServer };
const routeFor = (base: string | null): DeviceRoute | null =>
  base === tailscaleServer ? "tailscale" : base === publicServer ? "cloudflare" : null;

const macAt = (base: string | null) => (routeFor(base) ? "home" : (base ?? ""));

let server = savedServer();
const onPhone = () => ChittiNotifications?.phonePull();
const visible = () => AppState.currentState === "active";
const timing = { client: "android" as const };
function needsEnrolment(base: string | null) {
  const enrollment = base && enrollmentServer(base);
  return Boolean(enrollment && !ChittiNotifications?.enrolledDevice(enrollment));
}

let connectRequired = needsEnrolment(server);

function connectionFor(base: string | null) {
  return {
    url: base && !connectRequired ? wsUrl(base) : null,
    ...(base && enrollmentServer(base)
      ? {
          openSocket: (url: string, signal: AbortSignal) =>
            openDeviceSocket(base, url, signal) as unknown as Promise<ClientSocket>,
        }
      : {}),
  };
}

function clientFor(base: string | null): ChittiClient {
  return createClient({
    saved: connectRequired ? null : savedList(macAt(base)),
    ...connectionFor(base),
    newId: randomUUID,
    onPhone,
    onNotices: (notices) => ChittiNotifications?.showNotices(JSON.stringify(notices)),
    visible,
    timing,
  });
}

let client = clientFor(server);
if (server) ChittiNotifications?.configure(server, "chitti", enrollmentServer(server));
const listeners = new Set<() => void>();
let chatOnScreen: string | null = null;
const tellChat = () => client.onChat(chatOnScreen);
const readOnScreen = () => {
  if (chatOnScreen && visible()) client.chatSeen(chatOnScreen);
};
const LIST_SAVED_EVERY_MS = 10_000;
let saving: ReturnType<typeof setTimeout> | null = null;
function keepList() {
  if (saving) clearTimeout(saving);
  saving = null;
  const { state, hasState } = client.getSnapshot();
  if (hasState) saveList(macAt(server), state);
}
const onClient = () => {
  readOnScreen();
  if (client.getSnapshot().hasState) saving ??= setTimeout(keepList, LIST_SAVED_EVERY_MS);
};
let stopReading = client.subscribe(onClient);

AppState.addEventListener("change", (s) => {
  tellChat();
  if (s === "background") keepList();
  if (s !== "active") return;
  if (connectRequired !== needsEnrolment(server)) resetConnection();
  readOnScreen();
  client.reconnectNow(true);
  ChittiNotifications?.phonePull();
  void refreshRoute();
});

export function setChatOnScreen(botId: string | null) {
  chatOnScreen = botId;
  tellChat();
  readOnScreen();
}

export const getClient = () => client;
export const getServer = () => server ?? "";
export const serverChosen = () => server !== null;
export const currentMac = () => macAt(server);

export const needsDeviceLogin = () => connectRequired;
export const needsCodeFor = (base: string) => needsEnrolment(base);
export const fetchChitti = (path: string, init?: RequestInit) => fetchFrom(getServer(), path, init);

function resetConnection() {
  if (saving) clearTimeout(saving);
  saving = null;
  client.close();
  stopReading();
  connectRequired = needsEnrolment(server);
  client = clientFor(server);
  tellChat();
  stopReading = client.subscribe(onClient);
  if (connectRequired) {
    ChittiNotifications?.clear();
    forgetList();
  }
  for (const listener of listeners) listener();
}

ChittiNotifications?.addListener("onDeviceRemoved", ({ server: removed }) => {
  if (server && removed === enrollmentServer(server) && !connectRequired) resetConnection();
});

export function switchServer(value: string) {
  const next = serverOrigin(value);
  if (!next) return false;
  setAutomaticRoute(false);
  changeServer(next, true);
  return true;
}

let autoRoute = automaticRoute();
let lastSwitch = savedRouteSwitch();
let detectedHost: string | null = null;
let reach: RouteReach = { tailscale: "unknown", cloudflare: "unknown" };
let joined: { host: string; route: DeviceRoute } | null = null;
let routeVersion = 0;
let probing = false;
let checkAgain = false;
let redeeming = false;
const routeListeners = new Set<() => void>();
const readRoute = () => ({
  automatic: autoRoute,
  server,
  route: routeFor(server),
  lastSwitch,
  detectedHost,
  reach,
  joined,
});
let routeSnapshot = readRoute();

function publishRoute() {
  routeSnapshot = readRoute();
  for (const listener of routeListeners) listener();
}

function changeServer(next: string, manual: boolean) {
  if (next === server) return;
  const from = routeFor(server);
  const to = routeFor(next);
  const change = from && to ? routeSwitch(from, to, Date.now(), manual) : null;
  if (change) {
    lastSwitch = change;
    saveRouteSwitch(change);
  }
  saveServer(next);
  server = next;
  ChittiNotifications?.configure(next, "chitti", enrollmentServer(next));
  if (from && to && !connectRequired && !needsEnrolment(next)) {
    client.changeConnection(connectionFor(next));
  } else {
    detectedHost = null;
    resetConnection();
  }
  publishRoute();
}

export function setAutomaticRoute(on: boolean) {
  autoRoute = on;
  routeVersion++;
  saveAutomaticRoute(on);
  publishRoute();
  if (on) void refreshRoute();
}

async function probeRoute(route: DeviceRoute) {
  const base = routeServers[route];
  const request = new AbortController();
  const timer = setTimeout(() => request.abort(), 1_800);
  async function probe() {
    const load = (path: string) =>
      route === "tailscale"
        ? fetch(`${base}${path}`, { signal: request.signal, redirect: "error" })
        : fetchFrom(base, path, { signal: request.signal });
    const response = await load("/api/device-connection");
    if (response.status === 404 && (await load("/api/me")).ok) return { host: "", route };
    if (!response.ok) return null;
    return DeviceConnection.safeParse(await response.json()).data ?? null;
  }
  try {
    return await Promise.race([
      probe().catch(() => null),
      new Promise<null>((resolve) => request.signal.addEventListener("abort", () => resolve(null), { once: true })),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function refreshRoute() {
  if (!autoRoute || !routeFor(server) || AppState.currentState === "background" || redeeming || getDevicePairing())
    return;
  if (probing) {
    checkAgain = true;
    return;
  }
  probing = true;
  const version = routeVersion;
  try {
    const probed: Partial<RouteReach> = {};
    const result = await pickRoute(
      async (route) => {
        const answer = await probeRoute(route);
        probed[route] = answer?.route === route ? "ok" : "down";
        return answer;
      },
      Boolean(ChittiNotifications?.enrolledDevice(publicServer)),
    );
    if (version !== routeVersion) return;
    if (Object.entries(probed).some(([route, value]) => reach[route as DeviceRoute] !== value)) {
      reach = { ...reach, ...probed };
      publishRoute();
    }
    if (!result || redeeming || getDevicePairing()) return;
    const next = routeServers[result.route];
    if (next !== server) {
      changeServer(next, false);
    }
    if (result.host && result.host !== detectedHost) {
      detectedHost = result.host;
      publishRoute();
    }
  } finally {
    probing = false;
    if (checkAgain) {
      checkAgain = false;
      void refreshRoute();
    }
  }
}

export const phoneWasRemoved = () => {
  const enrollment = server && enrollmentServer(server);
  return Boolean(enrollment && ChittiNotifications?.deviceRemoved(enrollment));
};

export async function enrolPhone(code: string, name: string): Promise<EnrolResult> {
  const base = server;
  const enrollment = base && enrollmentServer(base);
  if (!enrollment || !ChittiNotifications) return "unavailable";
  redeeming = true;
  try {
    const result = await ChittiNotifications.enrolDevice(
      enrollment,
      code.trim(),
      name.trim().slice(0, 60) || "Android phone",
    );
    if (result === "connected" && server === base) resetConnection();
    return result;
  } finally {
    redeeming = false;
  }
}

export function getDevicePairing() {
  const enrollment = server && enrollmentServer(server);
  const stored = enrollment && ChittiNotifications?.devicePairing?.(enrollment);
  return stored ? (AndroidDevicePairing.safeParse(JSON.parse(stored)).data ?? null) : null;
}

export async function pollDevicePairing(): Promise<PairingResult> {
  const base = server;
  const enrollment = base && enrollmentServer(base);
  if (!enrollment || !ChittiNotifications) return "unavailable";
  const pairing = getDevicePairing();
  const result = await ChittiNotifications.pollDevicePairing(enrollment);
  if (result === "connected" && server === base) {
    if (pairing) {
      joined = { host: pairing.host, route: pairing.route };
      publishRoute();
    }
    ChittiNotifications.configure(base, "chitti", enrollment);
    resetConnection();
    void refreshRoute();
  }
  return result;
}

export async function cancelDevicePairing() {
  const enrollment = server && enrollmentServer(server);
  if (!enrollment || !ChittiNotifications) return;
  await ChittiNotifications.cancelDevicePairing(enrollment);
}

export function finishJoining() {
  if (!joined) return;
  joined = null;
  publishRoute();
}

let network: string | null = null;
NetInfo.addEventListener(({ isConnected, type }) => {
  const moved = isConnected && network !== null && type !== network;
  if (isConnected) network = type;
  if (moved && server && !connectRequired) client.changeConnection(connectionFor(server));
  void refreshRoute();
});
setInterval(() => visible() && void refreshRoute(), 15_000);
void refreshRoute();

export function useMacRoute() {
  return useSyncExternalStore(
    (listener) => {
      routeListeners.add(listener);
      return () => routeListeners.delete(listener);
    },
    () => routeSnapshot,
  );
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
  const state = useSyncExternalStore(c.subscribe, () => c.getSnapshot().state);
  const status = useSyncExternalStore(c.subscribe, () => c.getSnapshot().status);
  const hasState = useSyncExternalStore(c.subscribe, () => c.getSnapshot().hasState);
  return { state, status, hasState };
}

export function useLive() {
  const c = useClient();
  return useSyncExternalStore(c.subscribe, () => c.getSnapshot().live);
}

export function useStreaming(botId: string) {
  const c = useClient();
  return useSyncExternalStore(c.subscribe, () =>
    Object.values(c.getSnapshot().live).some((live) => live.botId === botId),
  );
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
  "/api/calls/key": "callKey",
  "/api/connections": "connections",
  "/api/sign-ins": "signIns",
  "/api/usage": "usage",
  "/api/subscriptions": "subscriptions",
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
  const { server: base } = useMacRoute();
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
    const timer = view || everyMs === 0 ? undefined : setInterval(refresh, everyMs);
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
