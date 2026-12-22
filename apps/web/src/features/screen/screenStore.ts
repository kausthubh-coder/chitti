import { type BrowserHold, type BrowserOutcome, browserHold, reopenedHold } from "@chitti/core/browserViewer.logic";
import { randomId } from "@chitti/core/client";
import { browserResource, DESKTOP, HUMAN } from "@chitti/core/protocol";
import { screenHolder } from "@chitti/core/today.logic";
import { useSyncExternalStore } from "react";
import { client } from "../../lib/store";

export type ScreenView = {
  botId: string;
  itemId: string | null;
  screen: "tab" | "desktop";
  full: boolean;
  openedAt: number;
  control?: BrowserHold;
  error: string | null;
} | null;

let view: ScreenView = null;
const listeners = new Set<() => void>();
const set = (next: ScreenView) => {
  view = next;
  for (const l of listeners) l();
};

export function controlLost(claimId: string) {
  if (view?.control?.claimId === claimId) set({ ...view, control: undefined });
}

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
  const current = view?.botId === botId && view.screen === screen ? view : null;
  set({
    botId,
    itemId: itemId ?? current?.itemId ?? null,
    screen,
    full: true,
    openedAt: current?.openedAt ?? openedAt,
    error: null,
    control:
      screen === "tab" ? reopenedHold(client.getSnapshot().state, botId, randomId(), current?.control) : undefined,
  });
}

export function seeScreen(botId: string) {
  watch(botId, screenHolder(client.getSnapshot().state, botId, "desktop")?.kind === "bot" ? "desktop" : "tab");
}

export async function takeOver(
  botId: string,
  itemId: string | null = null,
  screen: "tab" | "desktop" = "tab",
  openedAt = performance.now(),
) {
  watch(botId, screen, itemId, openedAt);
  const resource = screenResource(botId, screen);
  const driving = () => client.getSnapshot().state.leases[resource]?.holder === HUMAN;
  if (!driving()) {
    const receipt = await client.send({ type: "screen.take", botId, itemId, screen });
    if (!receipt.ok && !driving()) {
      if (view?.botId === botId && view.screen === screen) set({ ...view, error: receipt.error });
      return;
    }
  }
  const control = browserHold(client.getSnapshot().state, botId, randomId());
  if (view?.botId === botId && view.screen === screen && screen === "tab" && control) set({ ...view, control });
}

export async function giveBack(
  cancel = false,
  current: { botId: string; screen: "tab" | "desktop"; control?: BrowserHold } | null = view,
  outcome?: BrowserOutcome,
) {
  if (!current) return;
  const state = client.getSnapshot().state;
  const resource = screenResource(current.botId, current.screen);
  const lease = state.leases[resource];
  if (lease?.holder !== HUMAN) return;
  if (
    current.screen === "tab" &&
    (current === view || current.control) &&
    (current.control !== view?.control || current.control?.takeoverSeq !== state.takeOvers[resource]?.seq)
  )
    return;
  const since = state.takeOvers[resource]?.since ?? Date.now();
  const receipt = await client.send({
    type: "screen.give",
    epoch: lease.epoch,
    outcome,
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
