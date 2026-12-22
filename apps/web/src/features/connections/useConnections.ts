import type { SignInsView } from "@chitti/core/logins.logic";
import type {
  AddAccountRequest,
  AppSearch,
  ConnectionAccount,
  ConnectionsView,
  ConnectResult,
  McpResult,
  SaveMcpRequest,
  VaultLogin,
} from "@chitti/core/protocol";
import { useLayoutEffect, useRef, useState } from "react";
import { useRestView } from "../../lib/useRestView";

export type { ConnectionsView, ConnectResult, VaultLogin };

async function post(path: string, body: unknown, signal: AbortSignal): Promise<ConnectResult> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
    cache: "no-store",
  });
  return res.json().catch(() => ({ error: `Chitti answered ${res.status}` }));
}

export const addAccount = (request: AddAccountRequest, signal: AbortSignal) =>
  post("/api/connections/accounts", request, signal);

export const connectKriyan = (signal: AbortSignal) => post("/api/kriyan/connect", {}, signal);

export function useSignInTab() {
  const active = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);
  useLayoutEffect(() => () => active.current?.abort(), []);

  function cancel() {
    active.current?.abort();
    active.current = null;
    setOpening(false);
  }

  async function open(start: (signal: AbortSignal) => Promise<ConnectResult>): Promise<ConnectResult | undefined> {
    if (active.current) return;
    const tab = window.open("", "_blank");
    if (!tab) return { error: "Allow pop-ups for Chitti, then try again." };
    tab.opener = null;
    const request = new AbortController();
    active.current = request;
    setOpening(true);
    const blank = () => {
      try {
        return !tab.closed && tab.location.href === "about:blank";
      } catch {
        return false;
      }
    };
    const closeBlank = () => {
      if (blank()) tab.close();
    };
    request.signal.addEventListener("abort", closeBlank, { once: true });
    try {
      const result = await start(request.signal);
      if (request.signal.aborted) return;
      if (!result.url) closeBlank();
      else if (blank()) tab.location.href = result.url;
      return result;
    } catch {
      closeBlank();
      if (!request.signal.aborted) return { error: "Couldn't open the sign-in page. Try again." };
    } finally {
      request.signal.removeEventListener("abort", closeBlank);
      if (active.current === request && !request.signal.aborted) {
        active.current = null;
        setOpening(false);
      }
    }
  }

  return { opening, open, cancel };
}

export async function postPrivate(path: string, body: unknown, failed: string): Promise<string | null> {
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

export function connectOnePassword(token: string) {
  return postPrivate("/api/one-password/connect", { token }, "Couldn't connect 1Password. Try again.");
}

export function disconnectOnePassword() {
  return postPrivate("/api/one-password/disconnect", {}, "Couldn't disconnect 1Password. Try again.");
}

export function signOutBot(botId: string, site: string) {
  return postPrivate("/api/sign-ins/sign-out", { botId, site }, "Couldn't sign out. Try again.");
}

export function forgetPasskey(rpId: string, credentialId: string) {
  return postPrivate("/api/sign-ins/forget-passkey", { rpId, credentialId }, "Couldn't remove the passkey. Try again.");
}

export const useSignIns = () => useRestView<SignInsView>("signIns", "/api/sign-ins").data;

export const useConnections = () => useRestView<ConnectionsView>("connections", "/api/connections").data;

export const useAppSearch = (query: string) =>
  useRestView<AppSearch>(null, `/api/connections/apps?q=${encodeURIComponent(query)}`);

async function askServer(path: string, method: "POST" | "DELETE", body: unknown): Promise<McpResult> {
  try {
    const response = await fetch(`/api/connections/mcps${path}`, {
      method,
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    return (await response.json()) as McpResult;
  } catch {
    return { error: "Couldn't reach Chitti. Try again." };
  }
}

export const saveMcp = (request: SaveMcpRequest) => askServer("", "POST", request);

export const checkMcp = (id: string) => askServer(`/${id}/check`, "POST", {});

export const removeMcp = async (id: string) => (await askServer(`/${id}`, "DELETE", {})).error ?? null;

const accountPath = (app: string, name: string) =>
  `/api/connections/accounts/${encodeURIComponent(app)}/${encodeURIComponent(name)}`;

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
