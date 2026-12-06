import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";
import appConfig from "../../app.json";
import { deviceOrigin, serverOrigin } from "./deviceSession.logic";

const { publicServer } = appConfig.expo.extra;

const KEY = "chitti-server";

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

export const usesDeviceLogin = (server: string) => deviceOrigin(server, publicServer, debugDeviceServer);

export const wsUrl = (server: string) => `${server.replace(/^http/, "ws").replace(/\/$/, "")}/ws`;
