import type {
  AddAccountRequest,
  AppSearch,
  ConnectionAccount,
  ConnectionsView,
  ConnectResult,
  McpResult,
  SaveMcpRequest,
} from "@chitti/core/protocol";
import { Linking } from "react-native";
import { fetchChitti, useApi, useApiResult } from "../../lib/store";

const UNREACHABLE = "Couldn't reach the Mac. Try again.";

async function send<T>(path: string, init: RequestInit, fallback: T): Promise<T> {
  const res = await fetchChitti(path, init).catch(() => null);
  if (!res) return fallback;
  return res.json().catch(() => fallback) as Promise<T>;
}

const post = <T>(path: string, body: unknown, fallback: T) =>
  send<T>(
    path,
    { method: "POST", headers: { "content-type": "application/json", "x-chitti": "1" }, body: JSON.stringify(body) },
    fallback,
  );

const accountPath = (app: string, name: string) =>
  `/api/connections/accounts/${encodeURIComponent(app)}/${encodeURIComponent(name)}`;

export const useConnectionsView = () => useApi<ConnectionsView>("/api/connections");

export const useAppSearch = (query: string) =>
  useApiResult<AppSearch>(`/api/connections/apps?q=${encodeURIComponent(query)}`);

type Failed = { url?: undefined; server?: undefined; connected?: undefined; account?: undefined; error: string };

export async function openSignIn<R extends { url?: string; error?: string }>(
  start: Promise<R>,
  wanted: () => boolean,
): Promise<R | Failed> {
  const result = await start;
  if (result.url && wanted()) {
    try {
      await Linking.openURL(result.url);
    } catch {
      return { error: "Chitti couldn't open the sign-in page." };
    }
  }
  return result;
}

export const addAccount = (request: AddAccountRequest) =>
  post<ConnectResult>("/api/connections/accounts", request, { error: UNREACHABLE });

export const checkAccount = (app: string, name: string) =>
  post<ConnectionAccount | { error: string }>(`${accountPath(app, name)}/check`, {}, { error: UNREACHABLE });

async function remove(path: string): Promise<string | null> {
  const res = await fetchChitti(path, {
    method: "DELETE",
    headers: { "content-type": "application/json", "x-chitti": "1" },
  }).catch(() => null);
  if (!res) return UNREACHABLE;
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return res.ok && !body.error ? null : (body.error ?? `Chitti answered ${res.status}`);
}

export const removeAccount = (app: string, name: string) => remove(accountPath(app, name));

const MCPS = "/api/connections/mcps";

export const saveMcp = (request: SaveMcpRequest) => post<McpResult>(MCPS, request, { error: UNREACHABLE });

export const checkMcp = (id: string) => post<McpResult>(`${MCPS}/${id}/check`, {}, { error: UNREACHABLE });

export const removeMcp = (id: string) => remove(`${MCPS}/${id}`);

export const connectKriyan = () => post<ConnectResult>("/api/kriyan/connect", {}, { error: UNREACHABLE });
