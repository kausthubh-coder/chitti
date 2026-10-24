import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";

const KEY = "chitti-server";

export const defaultServer = () => String(Constants.expoConfig?.extra?.server ?? "https://chitti.taile36082.ts.net");

export function savedServer(): string {
  return SecureStore.getItem(KEY) ?? defaultServer();
}

export function saveServer(url: string) {
  SecureStore.setItem(KEY, url.replace(/\/$/, ""));
}

export const wsUrl = (server: string) => `${server.replace(/^http/, "ws").replace(/\/$/, "")}/ws`;
