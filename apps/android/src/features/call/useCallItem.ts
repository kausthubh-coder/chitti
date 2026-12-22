import { clock } from "@chitti/core/call.logic";
import type { BotState, ChatItemOf } from "@chitti/core/protocol";
import { useEffect, useState } from "react";

export type Call = ChatItemOf<"call">;

export function callOf(s: BotState | undefined, callId: string | null): Call | null {
  const item = callId ? s?.items.find((i) => i.id === callId) : undefined;
  return item?.kind === "call" ? item : null;
}

export function useCallClock(item: Call | null): string {
  const answeredAt = item?.answeredAt ?? null;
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
