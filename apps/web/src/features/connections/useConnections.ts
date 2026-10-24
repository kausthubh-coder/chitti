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

export async function addAccount(
  app: string,
  name: string,
): Promise<{ url?: string; connected?: true; error?: string }> {
  const res = await fetch("/api/connections/accounts", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ app, name }),
  });
  return res.json();
}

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
    return () => {
      alive = false;
      clearInterval(t);
      window.removeEventListener("focus", load);
    };
  }, []);
  return view;
}
