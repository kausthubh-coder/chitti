import { useEffect } from "react";
import { client } from "./store";

let wanted: { botId: string; itemId: string } | null = null;
const asked = "chitti-reveal";

const isOpen = (itemId: string) => client.getSnapshot().state.cards[itemId]?.status === "open";

export function revealMessage(botId: string, itemId: string) {
  wanted = { botId, itemId };
  if (!isOpen(itemId)) void client.openAt(botId, itemId);
  dispatchEvent(new Event(asked));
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
  const jump = () => placeOf(itemId)?.scrollIntoView({ block: "center", behavior: "instant" });
  jump();
  requestAnimationFrame(() => {
    jump();
    if (document.getElementById(`m-${itemId}`)) showMessage(itemId);
  });
}

export function useReveal(botId: string, ready: boolean, show: (itemId: string) => void) {
  useEffect(() => {
    if (!ready) return;
    const go = () => {
      if (wanted?.botId !== botId) return;
      const { itemId } = wanted;
      if (!isOpen(itemId) && !client.getSnapshot().state.bots[botId]?.items.some(({ id }) => id === itemId)) return;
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
