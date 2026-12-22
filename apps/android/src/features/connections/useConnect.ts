import type { ConnectResult } from "@chitti/core/protocol";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { addAccount, useConnectionsView } from "./connectionsApi";
import { useSignIn } from "./SignIn";

const FINISH_MS = 12_000;

export function useBackWithout(done: boolean, waiting: boolean) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!waiting || done) return setLate(false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const change = AppState.addEventListener("change", (state) => {
      clearTimeout(timer);
      if (state === "active") timer = setTimeout(() => setLate(true), FINISH_MS);
      else setLate(false);
    });
    return () => {
      clearTimeout(timer);
      change.remove();
    };
  }, [done, waiting]);
  return late;
}

export function useConnect({ app, name, card }: { app: string; name: string; card?: string }) {
  const view = useConnectionsView();
  const { opening, open, cancel } = useSignIn();
  const [result, setResult] = useState<ConnectResult>();
  const connected = view?.apps
    .find(({ key }) => key === app)
    ?.accounts.find((account) => account.name === result?.account && account.health === "working");
  const late = useBackWithout(connected !== undefined, result?.url !== undefined);
  return {
    view,
    connected,
    url: connected ? undefined : result?.url,
    waiting: opening || (result?.url !== undefined && !connected && !late),
    problem: result?.error ?? (late ? `${name} didn't finish connecting.` : null),
    start: async () => {
      setResult(undefined);
      const next = await open(() => addAccount({ app, ...(card ? { card } : {}) }));
      if (next) setResult(next.url || next.connected || next.error ? next : { error: "That didn't work. Try again." });
    },
    cancel: () => {
      cancel();
      setResult(undefined);
    },
  };
}
