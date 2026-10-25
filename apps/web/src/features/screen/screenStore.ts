import { useSyncExternalStore } from "react";
import { client } from "../../lib/store";

export type ScreenView = {
  mode: "watch" | "take";
  botId: string;
  itemId: string | null;
  since: number;
  screen: "tab" | "desktop";
} | null;

let view: ScreenView = null;
const listeners = new Set<() => void>();
const set = (next: ScreenView) => {
  view = next;
  for (const l of listeners) l();
};

export function useScreenView() {
  return useSyncExternalStore(
    (n) => {
      listeners.add(n);
      return () => listeners.delete(n);
    },
    () => view,
  );
}

export const watch = (botId: string, screen: "tab" | "desktop" = "tab") =>
  set({ mode: "watch", botId, itemId: null, since: Date.now(), screen });

export async function takeOver(botId: string, itemId: string | null = null, screen: "tab" | "desktop" = "tab") {
  const receipt = await client.send({ type: "screen.take", botId, itemId, screen });
  if (receipt.ok) set({ mode: "take", botId, itemId, since: Date.now(), screen });
}

export async function giveBack(cancel = false) {
  const current = view;
  if (current?.mode === "take") {
    const receipt = await client.send({
      type: "screen.give",
      botId: current.screen === "tab" ? current.botId : null,
      heldMs: Date.now() - current.since,
      cancel,
    });
    if (!receipt.ok) return;
  }
  set(null);
}

export const closeWatch = () => set(null);
