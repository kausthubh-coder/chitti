import { clock } from "@chitti/core/call.logic";
import type { BotState, ChatItemOf } from "@chitti/core/protocol";
import { useEffect, useState, useSyncExternalStore } from "react";
import { type CallSession, calls } from "./callSession";

export type Call = ChatItemOf<"call">;

export const onCall = (session: CallSession) => session.phase === "connecting" || session.phase === "live";

export function useCallSession() {
  return useSyncExternalStore(calls.subscribe, calls.get);
}

export function callOf(s: BotState | undefined, callId: string | null): Call | null {
  const item = callId ? s?.items.find((i) => i.id === callId) : undefined;
  return item?.kind === "call" ? item : null;
}

export function useCallClock(call: Call | null) {
  const answeredAt = call?.answeredAt ?? null;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!answeredAt) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, 1005 - ((Date.now() - answeredAt) % 1000));
    };
    tick();
    return () => clearTimeout(timer);
  }, [answeredAt]);
  return clock(answeredAt ? now - answeredAt : 0);
}
