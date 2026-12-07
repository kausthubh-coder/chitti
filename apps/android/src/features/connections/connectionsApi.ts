import type { ConnectionAccount, ConnectionsView, ConnectResult, ServerProbe, SignInKind } from "@chitti/core/protocol";
import { Linking } from "react-native";
import { fetchChitti, refreshApi, useApi } from "../../lib/store";

const UNREACHABLE = "Couldn't reach the Mac. Try again.";

async function send<T>(path: string, init: RequestInit, fallback: T): Promise<T> {
  const res = await fetchChitti(path, init).catch(() => null);
  if (!res) return fallback;
  return res.json().catch(() => fallback) as Promise<T>;
}

const post = <T>(path: string, body: unknown, fallback: T) =>
  send<T>(
    path,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    fallback,
  );

const accountPath = (app: string, name: string) =>
  `/api/connections/accounts/${encodeURIComponent(app)}/${encodeURIComponent(name)}`;

export const useConnectionsView = () => useApi<ConnectionsView>("/api/connections", 15_000);

export async function openSignIn(start: Promise<ConnectResult>): Promise<ConnectResult> {
  const result = await start;
  if (result.url) await Linking.openURL(result.url);
  if (result.connected) refreshApi();
  return result;
}

export const addAccount = (app: string, name: string, token?: string) =>
  post<ConnectResult>("/api/connections/accounts", { app, name, token }, { error: UNREACHABLE });

export const reconnectAccount = (app: string, name: string, token?: string) =>
  post<ConnectResult>("/api/connections/accounts", { app, name, token, reconnect: true }, { error: UNREACHABLE });

export const addServerWith = (url: string, auth: SignInKind, name: string, token?: string) =>
  post<ConnectResult>("/api/connections/servers", { url, auth, name, token }, { error: UNREACHABLE });

export const probeServer = (url: string) =>
  post<ServerProbe | { error: string }>("/api/connections/probe", { url }, { error: UNREACHABLE });

export const checkAccount = (app: string, name: string) =>
  post<ConnectionAccount | { error: string }>(`${accountPath(app, name)}/check`, {}, { error: UNREACHABLE });

export async function removeAccount(app: string, name: string): Promise<string | null> {
  const res = await fetchChitti(accountPath(app, name), {
    method: "DELETE",
    headers: { "content-type": "application/json" },
  }).catch(() => null);
  if (!res) return UNREACHABLE;
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return res.ok && !body.error ? null : (body.error ?? `Chitti answered ${res.status}`);
}

export const connectKriyan = () => post<ConnectResult>("/api/kriyan/connect", {}, { error: UNREACHABLE });
