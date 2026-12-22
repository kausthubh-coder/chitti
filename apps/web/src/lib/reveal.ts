import { useEffect } from "react";

let wanted: { botId: string; itemId: string } | null = null;
const asked = "chitti-reveal";

export function revealMessage(botId: string, itemId: string) {
  wanted = { botId, itemId };
  dispatchEvent(new Event(asked));
}

export function useReveal(botId: string, ready: boolean, show: (itemId: string) => void) {
  useEffect(() => {
    if (!ready) return;
    const go = () => {
      if (wanted?.botId !== botId) return;
      const { itemId } = wanted;
      wanted = null;
      requestAnimationFrame(() => show(itemId));
    };
    go();
    addEventListener(asked, go);
    return () => removeEventListener(asked, go);
  }, [botId, ready, show]);
}
