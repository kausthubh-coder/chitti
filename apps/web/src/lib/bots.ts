import { orderBots } from "@chitti/core/bots.logic";
import type { AppState } from "@chitti/core/protocol";
import { summarize } from "@chitti/core/state.logic";
import { useMemo } from "react";

export function useOrderedBots(state: AppState) {
  return useMemo(() => orderBots(Object.values(state.bots).map((s) => ({ ...summarize(s), state: s }))), [state]);
}
