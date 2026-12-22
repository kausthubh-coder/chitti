import { screenHolder } from "@chitti/core/today.logic";
import { router, usePathname } from "expo-router";
import { getClient } from "../../lib/store";
import { screens } from "./screenStore";

const inUse = (botId: string) =>
  screenHolder(getClient().getSnapshot().state, botId, "desktop")?.kind === "bot" ? "desktop" : "tab";

export function useOpenScreen(botId: string) {
  const path = usePathname();
  return (mode: "watch" | "take", screen: "tab" | "desktop" = inUse(botId), itemId?: string) => {
    if (screen === "desktop" || path !== `/b/${botId}`)
      router.push({
        pathname: "/screen/[id]",
        params: { id: botId, mode, screen, ...(itemId ? { item: itemId } : {}) },
      });
    else if (mode === "take") void screens.take(botId, itemId);
    else screens.watch(botId, itemId);
  };
}
