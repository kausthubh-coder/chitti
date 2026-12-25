import { type ChittiClient, type ClientSnapshot, type ClientSocket, createClient } from "@chitti/core/client";
import { keepSame } from "@chitti/core/keepSame.logic";
import { AndroidDevicePairing, type DeviceRoute, type RestView } from "@chitti/core/protocol";
import NetInfo from "@react-native-community/netinfo";
import { randomUUID } from "expo-crypto";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import appConfig from "../../app.json";
import { ChittiNotifications, type EnrolResult, type PairingResult } from "../../modules/chitti-notifications";
import { serverOrigin } from "./deviceSession.logic";
import { MacUnreachable } from "./deviceSocket.logic";
import { fetchFrom, openDeviceSocket } from "./deviceTransport";
import { openFirstRoute, type RouteReach, routeSwitch } from "./routePicker.logic";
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

let autoRoute = automaticRoute();
let lastSwitch = savedRouteSwitch();
let reach: RouteReach = { tailscale: "unknown", cloudflare: "unknown" };
let joined: { host: string; route: DeviceRoute } | null = null;
let macOff = false;
let seeking = false;
let redeeming = false;
const routeListeners = new Set<() => void>();
const readRoute = () => ({
  automatic: autoRoute,
  server,
  route: routeFor(server),
  lastSwitch,
  reach,
  joined,
});
let routeSnapshot = readRoute();

function publishRoute() {
  routeSnapshot = readRoute();
  for (const listener of routeListeners) listener();
}

function heardFrom(route: DeviceRoute, answer: RouteReach[DeviceRoute]) {
  if (reach[route] === answer) return;
  reach = { ...reach, [route]: answer };
  publishRoute();
}

async function openRoute(route: DeviceRoute, signal: AbortSignal) {
  const base = routeServers[route];
  try {
    const line = await openDeviceSocket(base, wsUrl(base), signal);
    macOff = false;
    heardFrom(route, "ok");
    return line as unknown as ClientSocket;
  } catch (error) {
    if (error instanceof MacUnreachable) macOff = true;
    if (!signal.aborted) heardFrom(route, "down");
    throw error;
  }
}

function connectionFor(base: string | null) {
  const url = base && !connectRequired ? wsUrl(base) : null;
  const route = routeFor(base);
  if (!base || (!route && !enrollmentServer(base))) return { url };
  if (!route)
    return {
      url,
      openSocket: (url: string, signal: AbortSignal) =>
        openDeviceSocket(base, url, signal) as unknown as Promise<ClientSocket>,
    };
  return {
    url,
    async openSocket(_: string, signal: AbortSignal) {
      const both = autoRoute && ChittiNotifications?.enrolledDevice(publicServer);
      const first = await openFirstRoute(both ? ["tailscale", "cloudflare"] : [route], (route) =>
        openRoute(route, signal),
      );
      const asked = client;
      first.tailscaleLater?.then(
        (line) => moveToTailscale(asked, line),
        () => {},
      );
      if (!signal.aborted) takeServer(routeServers[first.route], false);
      return first.line;
    },
  };
}

async function whyOffline() {
  const { isConnected, isInternetReachable } = await NetInfo.fetch();
  if (isConnected === false || isInternetReachable === false) return "no-internet";
  return macOff ? "mac-off" : null;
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
    whyOffline,
  });
}

let client = clientFor(server);
const tellPhone = () => {
  if (!server) return;
  const other = Object.values(routeServers).find((base) => base !== server);
  const canFallBack = autoRoute && routeFor(server) && ChittiNotifications?.enrolledDevice(publicServer);
  ChittiNotifications?.configure(server, "chitti", enrollmentServer(server), canFallBack ? (other ?? null) : null);
};
tellPhone();
const listeners = new Set<() => void>();
let onScreen: { botId: string } | null = null;
const tellChat = () => client.onChat(onScreen?.botId ?? null);
const readOnScreen = () => {
  if (onScreen && visible()) client.chatSeen(onScreen.botId);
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
  void seekTailscale();
});

export function useBotOnScreen(botId: string) {
  useFocusEffect(
    useCallback(() => {
      const mine = { botId };
      onScreen = mine;
      tellChat();
      readOnScreen();
      return () => {
        if (onScreen !== mine) return;
        onScreen = null;
        tellChat();
      };
    }, [botId]),
  );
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

function takeServer(next: string, manual: boolean) {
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
  tellPhone();
  publishRoute();
}

function changeServer(next: string, manual: boolean) {
  if (next === server) return;
  const sameMac = routeFor(server) && routeFor(next);
  takeServer(next, manual);
  if (sameMac && !connectRequired && !needsEnrolment(next)) client.changeConnection(connectionFor(next));
  else resetConnection();
}

export function setAutomaticRoute(on: boolean) {
  autoRoute = on;
  saveAutomaticRoute(on);
  tellPhone();
  publishRoute();
  if (on) void seekTailscale();
}

const canMoveToTailscale = () =>
  autoRoute && routeFor(server) === "cloudflare" && visible() && !redeeming && !getDevicePairing();

function moveToTailscale(asked: ChittiClient, line: ClientSocket) {
  if (asked !== client || !canMoveToTailscale()) return line.close();
  if (connectRequired) {
    line.close();
    changeServer(tailscaleServer, false);
    return;
  }
  takeServer(tailscaleServer, false);
  client.adopt(line);
}

async function seekTailscale() {
  if (seeking || !canMoveToTailscale()) return;
  seeking = true;
  const asked = client;
  try {
    moveToTailscale(asked, await openRoute("tailscale", new AbortController().signal));
  } catch {
  } finally {
    seeking = false;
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
    tellPhone();
    resetConnection();
    void seekTailscale();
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
  const next = isConnected ? type : "none";
  const moved = network !== null && next !== network;
  network = next;
  if (!moved || next === "none") return;
  client.reconnectNow();
  void seekTailscale();
});
setInterval(() => void seekTailscale(), 15_000);
void seekTailscale();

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
  const offline = useSyncExternalStore(c.subscribe, () => c.getSnapshot().offline);
  return { state, status, offline, hasState };
}

export function useKept<T>(value: T): T {
  const kept = useRef(value);
  kept.current = keepSame(kept.current, value);
  return kept.current;
}

export function useFromChitti<T>(read: (snapshot: ClientSnapshot) => T): T {
  const c = useClient();
  const kept = useRef<T>(undefined);
  return useSyncExternalStore(c.subscribe, () => {
    const value = keepSame(kept.current, read(c.getSnapshot()));
    kept.current = value;
    return value;
  });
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
  const mac = macAt(base);
  const [result, setResult] = useState<{ mac: string; value: T | null } | null>(null);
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
          if (!request.signal.aborted) setResult({ mac, value });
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
  }, [path, everyMs, base, mac, view, version, load, attempt]);
  return { data: result?.mac === mac ? result.value : null, failed, loading, retry: () => setAttempt((n) => n + 1) };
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
