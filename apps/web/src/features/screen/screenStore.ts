import { useSyncExternalStore } from "react";
import { client } from "../../lib/store";

export type ScreenView = { mode: "watch" | "take"; botId: string; itemId: string | null; since: number } | null;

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

export const watch = (botId: string) => set({ mode: "watch", botId, itemId: null, since: Date.now() });

export async function takeOver(botId: string, itemId: string | null = null) {
  set({ mode: "take", botId, itemId, since: Date.now() });
  const receipt = await client.send({ type: "screen.take", botId, itemId });
  if (!receipt.ok) set(null);
}

export async function giveBack(cancel = false) {
  const current = view;
  set(null);
  if (current?.mode === "take") await client.send({ type: "screen.give", heldMs: Date.now() - current.since, cancel });
}

export const closeWatch = () => set(null);
