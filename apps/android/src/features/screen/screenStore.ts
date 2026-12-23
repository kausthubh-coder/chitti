import {
  type BrowserHold,
  type BrowserOutcome,
  browserHold,
  hasControl,
  reopenedHold,
} from "@chitti/core/browserViewer.logic";
import { browserResource, HUMAN } from "@chitti/core/protocol";
import { randomUUID } from "expo-crypto";
import { useFocusEffect } from "expo-router";
import { useCallback, useId, useSyncExternalStore } from "react";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";

export type ScreenView = {
  control?: BrowserHold;
  botId: string;
  itemId: string | null;
  full: boolean;
  error: string | null;
} | null;

let view: ScreenView = null;
const lastSeenChat = new Map<string, string>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const notify = () => {
  for (const listener of listeners) listener();
};
const set = (next: ScreenView) => {
  view = next;
  notify();
};

export function controlLost(claimId: string) {
  if (view?.control?.claimId === claimId) set({ ...view, control: undefined });
}

export function useScreenView() {
  return useSyncExternalStore(subscribe, () => view);
}

export function useIsLastSeenChat(botId: string) {
  const chat = useId();
  useFocusEffect(
    useCallback(() => {
      lastSeenChat.set(botId, chat);
      notify();
    }, [botId, chat]),
  );
  return useSyncExternalStore(subscribe, () => lastSeenChat.get(botId) === chat);
}

export const driving = (botId: string) =>
  getClient().getSnapshot().state.leases[browserResource(botId)]?.holder === HUMAN;

export const screens = {
  watch(botId: string, itemId: string | null = null) {
    const { state } = getClient().getSnapshot();
    const current = view?.botId === botId ? view : null;
    set({
      botId,
      itemId: itemId ?? current?.itemId ?? null,
      full: true,
      error: null,
      control: reopenedHold(state, botId, randomUUID(), current?.control),
    });
  },
  async take(botId: string, itemId: string | null = null) {
    screens.watch(botId, itemId);
    if (!driving(botId)) {
      feel.commit();
      const receipt = await getClient().send({ type: "screen.take", botId, itemId, screen: "tab" });
      if (!receipt.ok && !driving(botId)) {
        if (view?.botId === botId) set({ ...view, error: receipt.error });
        return;
      }
    }
    const control = browserHold(getClient().getSnapshot().state, botId, randomUUID());
    if (view?.botId === botId && control) set({ ...view, control });
  },
  async give(cancel = false, botId = view?.botId, outcome?: BrowserOutcome, control?: BrowserHold) {
    const current = view;
    if (!botId || !driving(botId)) return;
    const state = getClient().getSnapshot().state;
    const resource = browserResource(botId);
    if (control && control !== current?.control) return;
    if ((control || cancel) && current?.control?.takeoverSeq !== state.takeOvers[resource]?.seq) return;
    const since = state.takeOvers[resource]?.since ?? Date.now();
    feel.commit();
    const receipt = await getClient().send({
      type: "screen.give",
      epoch: state.leases[resource]?.epoch,
      outcome,
      takeoverSeq: state.takeOvers[resource]?.seq,
      botId,
      heldMs: Math.max(0, Date.now() - since),
      cancel,
    });
    if (!receipt.ok && current?.botId === botId && view === current) set({ ...current, error: receipt.error });
  },
  uncoverChat(botId: string) {
    if (view?.botId === botId && !hasControl(getClient().getSnapshot().state, botId, view.control)) screens.show(false);
  },
  show(full: boolean) {
    if (view && view.full !== full) set({ ...view, full });
  },
  async close() {
    await screens.give(true);
    set(null);
  },
};
