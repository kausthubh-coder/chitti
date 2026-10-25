import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";

const KEY = "chitti-server";

const defaultServer = (): string | null => {
  const built = Constants.expoConfig?.extra?.server;
  return typeof built === "string" && built ? built : null;
};

export function savedServer(): string | null {
  return SecureStore.getItem(KEY) ?? defaultServer();
}

export function saveServer(url: string) {
  SecureStore.setItem(KEY, url.replace(/\/$/, ""));
}

export const wsUrl = (server: string) => `${server.replace(/^http/, "ws").replace(/\/$/, "")}/ws`;
