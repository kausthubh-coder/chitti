import { browserResource, HUMAN } from "@chitti/core/protocol";
import { useSyncExternalStore } from "react";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";

export type ScreenView = { botId: string; itemId: string | null; full: boolean; error: string | null } | null;

let view: ScreenView = null;
const listeners = new Set<() => void>();
const set = (next: ScreenView) => {
  view = next;
  for (const listener of listeners) listener();
};

export function useScreenView() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => view,
  );
}

export const driving = (botId: string) =>
  getClient().getSnapshot().state.leases[browserResource(botId)]?.holder === HUMAN;

export const screens = {
  watch(botId: string, itemId: string | null = null) {
    if (view?.botId === botId) set({ ...view, itemId: itemId ?? view.itemId, full: true, error: null });
    else set({ botId, itemId, full: true, error: null });
  },
  async take(botId: string, itemId: string | null = null) {
    screens.watch(botId, itemId);
    if (driving(botId)) return;
    feel.commit();
    const receipt = await getClient().send({ type: "screen.take", botId, itemId, screen: "tab" });
    if (!receipt.ok && view?.botId === botId) set({ ...view, error: receipt.error });
  },
  async give(cancel = false, botId = view?.botId) {
    const current = view;
    if (!botId || !driving(botId)) return;
    const state = getClient().getSnapshot().state;
    const since = state.takeOvers[browserResource(botId)]?.since ?? Date.now();
    feel.commit();
    const receipt = await getClient().send({
      type: "screen.give",
      takeoverSeq: state.takeOvers[browserResource(botId)]?.seq,
      botId,
      heldMs: Math.max(0, Date.now() - since),
      cancel,
    });
    if (!receipt.ok && current?.botId === botId && view === current) set({ ...current, error: receipt.error });
  },
  show(full: boolean) {
    if (view && view.full !== full) set({ ...view, full });
  },
  async close() {
    await screens.give(true);
    set(null);
  },
};
