import { botRows } from "@chitti/core/state.logic";
import { useFromChitti } from "./store";

export const useOrderedBots = () => useFromChitti(({ state }) => botRows(state));
