import { useEffect, useState } from "react";

export type AccountStatus = { name: string; identity: string | null; state: "connected" | "expired" };
export type AppStatus = {
  key: string;
  name: string;
  integration: string | null;
  accounts: AccountStatus[];
  tools: number;
  examples: Partial<Record<"read" | "write" | "send" | "delete", string[]>>;
  state: "connected" | "expired" | "not-connected";
  featured: boolean;
  signIn: "oauth" | "token";
  tokenPage: string | null;
};
export type ConnectionsView = {
  consoleUrl: string | null;
  executorError: string | null;
  apps: AppStatus[];
  logins: { title: string; host: string; method: "passkey" | "password" }[];
  vault: { name: string; items: number };
  passkeys: string[];
  kriyan: { connected: boolean } | null;
};

export type ConnectResult = { url?: string; connected?: true; error?: string };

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

const CHANGED = "chitti:connections";

export const refreshConnections = () => window.dispatchEvent(new Event(CHANGED));

export function useConnections() {
  const [view, setView] = useState<ConnectionsView | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/connections")
        .then((r) => r.json())
        .then((v: ConnectionsView) => alive && setView(v))
        .catch(() => {});
    load();
    const t = setInterval(load, 30_000);
    window.addEventListener("focus", load);
    window.addEventListener(CHANGED, load);
    return () => {
      alive = false;
      clearInterval(t);
      window.removeEventListener("focus", load);
      window.removeEventListener(CHANGED, load);
    };
  }, []);
  return view;
}
