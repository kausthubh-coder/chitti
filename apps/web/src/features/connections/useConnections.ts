import type {
  ConnectionAccount,
  ConnectionsView,
  ConnectResult,
  ServerProbe,
  SignInKind,
  VaultLogin,
} from "@chitti/core/protocol";
import { useRestView } from "../../lib/useRestView";

export type { ConnectionsView, ConnectResult, VaultLogin };

async function post(path: string, body: unknown): Promise<ConnectResult> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.json().catch(() => ({ error: `Chitti answered ${res.status}` }));
}

export const addAccount = (app: string, name: string, token?: string) =>
  post("/api/connections/accounts", { app, name, token });

export const addServer = (url: string) => post("/api/connections/servers", { url });

export const connectKriyan = () => post("/api/kriyan/connect", {});

export async function signInTab(start: () => Promise<ConnectResult>): Promise<ConnectResult> {
  const tab = window.open("", "_blank");
  const result: ConnectResult = await start().catch((e: unknown) => ({
    error: e instanceof Error ? e.message : String(e),
  }));
  if (result.url && tab) {
    tab.opener = null;
    tab.location.href = result.url;
  } else {
    tab?.close();
    if (result.url) window.open(result.url, "_blank", "noopener");
  }
  return result;
}

async function postPrivate(path: string, body: unknown, failed: string): Promise<string | null> {
  try {
    const response = await fetch(path, {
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

export function addLogin(fields: { host: string; username: string; password: string; authenticator: string }) {
  return postPrivate("/api/logins", fields, "Couldn't save the login. Try again.");
}

export function signOutBot(botId: string, site: string) {
  return postPrivate("/api/sign-ins/sign-out", { botId, site }, "Couldn't sign out. Try again.");
}

export function forgetPasskey(rpId: string, credentialId: string) {
  return postPrivate("/api/sign-ins/forget-passkey", { rpId, credentialId }, "Couldn't remove the passkey. Try again.");
}

export type SignInsView = {
  sessions: { site: string; bots: { botId: string; expiresAt: number | null }[] }[];
  passkeys: { site: string; rpId: string; credentialId: string }[];
};

export const useSignIns = () => useRestView<SignInsView>("signIns", "/api/sign-ins").data;

export const useConnections = () => useRestView<ConnectionsView>("connections", "/api/connections").data;

export const reconnectAccount = (app: string, name: string, token?: string) =>
  post("/api/connections/accounts", { app, name, token, reconnect: true });

export const addServerWith = (url: string, auth: SignInKind, name: string, token?: string) =>
  post("/api/connections/servers", { url, auth, name, token });

const accountPath = (app: string, name: string) =>
  `/api/connections/accounts/${encodeURIComponent(app)}/${encodeURIComponent(name)}`;

export async function probeServer(url: string): Promise<ServerProbe | { error: string }> {
  const res = await fetch("/api/connections/probe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  }).catch(() => null);
  if (!res) return { error: "Couldn't reach Chitti. Try again." };
  return res.json().catch(() => ({ error: `Chitti answered ${res.status}` }));
}

export async function checkAccount(app: string, name: string): Promise<ConnectionAccount | { error: string }> {
  const res = await fetch(`${accountPath(app, name)}/check`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  }).catch(() => null);
  if (!res) return { error: "Couldn't reach Chitti. Try again." };
  return res.json().catch(() => ({ error: `Chitti answered ${res.status}` }));
}

export async function removeAccount(app: string, name: string): Promise<string | null> {
  const res = await fetch(accountPath(app, name), {
    method: "DELETE",
    headers: { "content-type": "application/json" },
  }).catch(() => null);
  if (!res) return "Couldn't reach Chitti. Try again.";
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return res.ok && !body.error ? null : (body.error ?? `Chitti answered ${res.status}`);
}
