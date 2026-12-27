import { isLoaded } from "@chitti/core/sync.logic";
import { useEffect } from "react";
import { navigate } from "./router";
import { client } from "./store";

let wanted: { botId: string; itemId: string } | null = null;
const asked = "chitti-reveal";
const landing = "chitti-landing";

const isOpen = (itemId: string) => client.getSnapshot().state.cards[itemId]?.status === "open";

export function revealMessage(botId: string, itemId: string) {
  wanted = { botId, itemId };
  if (!isOpen(itemId)) void client.openAt(botId, itemId);
  dispatchEvent(new Event(asked));
}

export function openAsk(botId: string, itemId: string) {
  navigate({ name: "bot", botId });
  revealMessage(botId, itemId);
}

function placeOf(itemId: string) {
  let place =
    document.getElementById(`m-${itemId}`) ??
    document.getElementById(`request-${itemId}`) ??
    document.getElementById(`call-${itemId}`);
  while (place && !place.offsetHeight) place = place.nextElementSibling as HTMLElement | null;
  return place;
}

function land(itemId: string, showMessage: (itemId: string) => void) {
  dispatchEvent(new CustomEvent(landing, { detail: itemId }));
  const jump = () => placeOf(itemId)?.scrollIntoView({ block: "center", behavior: "instant" });
  jump();
  requestAnimationFrame(() => {
    jump();
    if (document.getElementById(`m-${itemId}`)) showMessage(itemId);
    const card = document.getElementById(`request-${itemId}`);
    if (!card) return;
    card.tabIndex = -1;
    card.focus({ preventScroll: true });
  });
}

export function useLanding(onLand: (itemId: string) => void) {
  useEffect(() => {
    const land = (event: Event) => onLand((event as CustomEvent<string>).detail);
    addEventListener(landing, land);
    return () => removeEventListener(landing, land);
  }, [onLand]);
}

export function useReveal(botId: string, ready: boolean, show: (itemId: string) => void) {
  useEffect(() => {
    if (!ready) return;
    const go = () => {
      if (wanted?.botId !== botId) return;
      const { itemId } = wanted;
      const s = client.getSnapshot().state.bots[botId];
      if (!s || !(isOpen(itemId) || isLoaded(s, itemId))) return;
      wanted = null;
      requestAnimationFrame(() => land(itemId, show));
    };
    go();
    addEventListener(asked, go);
    const unsubscribe = client.subscribe(go);
    return () => {
      removeEventListener(asked, go);
      unsubscribe();
    };
  }, [botId, ready, show]);
}
