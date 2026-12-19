import { browserResource, DESKTOP, HUMAN } from "@chitti/core/protocol";
import { useSyncExternalStore } from "react";
import { client } from "../../lib/store";

export type ScreenView = {
  botId: string;
  itemId: string | null;
  screen: "tab" | "desktop";
  full: boolean;
  openedAt: number;
  error: string | null;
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

export const screenResource = (botId: string, screen: "tab" | "desktop") =>
  screen === "tab" ? browserResource(botId) : DESKTOP;

export function watch(
  botId: string,
  screen: "tab" | "desktop" = "tab",
  itemId: string | null = null,
  openedAt = performance.now(),
) {
  if (view?.botId === botId && view.screen === screen)
    set({ ...view, itemId: itemId ?? view.itemId, full: true, error: null });
  else set({ botId, itemId, screen, full: true, openedAt, error: null });
}

export async function takeOver(
  botId: string,
  itemId: string | null = null,
  screen: "tab" | "desktop" = "tab",
  openedAt = performance.now(),
) {
  watch(botId, screen, itemId, openedAt);
  const held = client.getSnapshot().state.leases[screenResource(botId, screen)];
  if (held?.holder === HUMAN) return;
  const receipt = await client.send({ type: "screen.take", botId, itemId, screen });
  if (!receipt.ok && view) set({ ...view, error: receipt.error });
}

export async function giveBack(cancel = false, current: { botId: string; screen: "tab" | "desktop" } | null = view) {
  if (!current) return;
  const state = client.getSnapshot().state;
  const resource = screenResource(current.botId, current.screen);
  if (state.leases[resource]?.holder !== HUMAN) return;
  const since = state.takeOvers[resource]?.since ?? Date.now();
  const receipt = await client.send({
    type: "screen.give",
    takeoverSeq: state.takeOvers[resource]?.seq,
    botId: current.screen === "tab" ? current.botId : null,
    heldMs: Math.max(0, Date.now() - since),
    cancel,
  });
  if (!receipt.ok && view) set({ ...view, error: receipt.error });
}

export const minimize = () => view && set({ ...view, full: false });
export const expand = () => view && set({ ...view, full: true });

export async function closeScreen() {
  await giveBack(true);
  set(null);
}
