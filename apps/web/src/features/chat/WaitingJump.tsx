import { openRequests } from "@chitti/core/chat.logic";
import { ArrowDown, ArrowUp } from "lucide-react";
import { type RefObject, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { useChitti } from "../../lib/store";
import { requestInChat, showAskedRequest, showRequest } from "./request";

const ROW_PX = 44;
const HEADER_PX = 120;
const SCROLL_REST_MS = 120;

type Offscreen = { id: string; above: boolean };

export function WaitingJump({ botId, scroller }: { botId: string; scroller: RefObject<HTMLDivElement | null> }) {
  const { state } = useChitti();
  const ids = useMemo(() => openRequests(state.cards, botId).map((card) => card.id), [state.cards, botId]);
  const [offscreen, setOffscreen] = useState<Offscreen[]>([]);
  useEffect(() => {
    const root = scroller.current;
    if (!root || !ids.length) return setOffscreen([]);
    let timer = 0;
    const measureAtRest = () => {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        showAskedRequest();
        const view = root.getBoundingClientRect();
        const ceiling = (root.parentElement?.getBoundingClientRect().top ?? view.top) + HEADER_PX;
        const floor = view.bottom - (Number.parseFloat(root.style.getPropertyValue("--composer")) || 90);
        const next = ids.flatMap((id) => {
          const box = requestInChat(id)?.getBoundingClientRect();
          if (!box?.height || (box.bottom > ceiling && box.top < floor - 40)) return [];
          return [{ id, above: box.bottom <= ceiling }];
        });
        setOffscreen((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
      }, SCROLL_REST_MS);
    };
    measureAtRest();
    root.addEventListener("scroll", measureAtRest, { passive: true });
    const resized = new ResizeObserver(measureAtRest);
    resized.observe(root);
    if (root.firstElementChild) resized.observe(root.firstElementChild);
    return () => {
      clearTimeout(timer);
      root.removeEventListener("scroll", measureAtRest);
      resized.disconnect();
    };
  }, [ids, scroller]);
  const next = offscreen[0];
  const shown = Boolean(next);
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!shown || !root) return;
    root.scrollTop += ROW_PX;
    return () => {
      root.scrollTop -= ROW_PX;
    };
  }, [shown, scroller]);
  if (!next) return null;
  const Arrow = next.above ? ArrowUp : ArrowDown;
  return (
    <div className="waiting-row">
      <button
        type="button"
        onClick={() => {
          const content = requestInChat(next.id);
          if (content) showRequest(content);
        }}
      >
        {offscreen.length} waiting for you
        <Arrow className="i s" aria-hidden />
      </button>
    </div>
  );
}
