import type { AppState } from "@chitti/core/protocol";
import { botRows } from "@chitti/core/state.logic";
import { useMemo } from "react";

export const useOrderedBots = (state: AppState) => useMemo(() => botRows(state), [state]);
