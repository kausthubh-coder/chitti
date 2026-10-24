import { useEffect, useState } from "react";

export type AppStatus = {
  key: string;
  name: string;
  integration: string | null;
  identity: string | null;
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
};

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
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  return view;
}
