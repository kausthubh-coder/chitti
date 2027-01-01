import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import appConfig from "../../app.json";
import { ChittiNotifications } from "../../modules/chitti-notifications";
import { deviceOrigin, serverOrigin } from "./deviceSession.logic";
import type { RouteSwitch } from "./routePicker.logic";

export const { publicServer } = appConfig.expo.extra;
const builtTailscaleServer = Constants.expoConfig?.extra?.tailscaleServer;
export const tailscaleServer = typeof builtTailscaleServer === "string" ? serverOrigin(builtTailscaleServer) : null;

const KEY = "chitti-server";
const AUTOMATIC = "chitti-auto-route";
const LAST_SWITCH = "chitti-route-switch";

export const automaticRoute = () => SecureStore.getItem(AUTOMATIC) !== "off";
export const saveAutomaticRoute = (on: boolean) => SecureStore.setItem(AUTOMATIC, on ? "on" : "off");
export function savedRouteSwitch(): RouteSwitch | null {
  try {
    return JSON.parse(SecureStore.getItem(LAST_SWITCH) ?? "null");
  } catch {
    return null;
  }
}
export const saveRouteSwitch = (change: RouteSwitch) => SecureStore.setItem(LAST_SWITCH, JSON.stringify(change));

const defaultServer = (): string | null => {
  const built = Constants.expoConfig?.extra?.server;
  return typeof built === "string" && built ? built : null;
};

export function savedServer(): string | null {
  return serverOrigin(SecureStore.getItem(KEY) ?? defaultServer() ?? "");
}

export function saveServer(server: string) {
  SecureStore.setItem(KEY, server);
}

const development = Constants.expoConfig?.extra?.deviceServer;
const debugDeviceServer = typeof development === "string" ? serverOrigin(development) : null;

export function enrollmentServer(server: string) {
  if (deviceOrigin(server, publicServer, debugDeviceServer)) return server;
  if (
    server === tailscaleServer &&
    (ChittiNotifications?.enrolledDevice(publicServer) || ChittiNotifications?.deviceRemoved(publicServer))
  )
    return publicServer;
  return null;
}

export const wsUrl = (server: string) => `${server.replace(/^http/, "ws").replace(/\/$/, "")}/ws`;
