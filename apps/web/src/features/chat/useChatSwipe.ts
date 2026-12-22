import { type RefObject, useEffect, useRef } from "react";

const DECIDE_PX = 10;
const TIMES_PX = 68;
const REPLY_PX = 56;
const REPLY_AT = 44;
const SCROLLS_SIDEWAYS = "pre, table, .files, input, textarea, select, [data-sideways], .vwave";

type Drag = { x: number; y: number; row: HTMLElement | null; kind: "times" | "reply" | null; armed: boolean };

const resist = (distance: number, limit: number) => limit * (1 - Math.exp(-distance / limit));

export function useChatSwipe(chat: RefObject<HTMLDivElement | null>, onReply: (itemId: string) => void) {
  const reply = useRef(onReply);
  reply.current = onReply;
  useEffect(() => {
    const el = chat.current;
    if (!el) return;
    let drag: Drag | null = null;
    const settle = () => {
      if (!drag) return;
      const { kind, row, armed } = drag;
      drag = null;
      el.classList.remove("pulling");
      el.style.removeProperty("--times");
      row?.classList.remove("swiping", "armed");
      row?.style.removeProperty("--swipe");
      if (kind === "reply" && armed && row) reply.current(row.id.slice(2));
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== "touch" || !event.isPrimary || !(event.target instanceof Element)) return;
      if (event.target.closest(SCROLLS_SIDEWAYS)) return;
      drag = {
        x: event.clientX,
        y: event.clientY,
        row: event.target.closest<HTMLElement>(".mrow"),
        kind: null,
        armed: false,
      };
    };
    const move = (event: PointerEvent) => {
      if (!drag || !event.isPrimary) return;
      const dx = event.clientX - drag.x;
      const dy = event.clientY - drag.y;
      if (!drag.kind) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < DECIDE_PX) return;
        if (Math.abs(dx) < Math.abs(dy) * 1.5 || (dx > 0 && !drag.row)) {
          drag = null;
          return;
        }
        drag.kind = dx < 0 ? "times" : "reply";
        if (drag.kind === "times") el.classList.add("pulling");
        else drag.row?.classList.add("swiping");
      }
      if (drag.kind === "times") {
        el.style.setProperty("--times", `${resist(Math.max(0, -dx), TIMES_PX).toFixed(1)}px`);
        return;
      }
      const pulled = resist(Math.max(0, dx), REPLY_PX);
      drag.row?.style.setProperty("--swipe", pulled.toFixed(1));
      const armed = pulled >= REPLY_AT;
      if (armed !== drag.armed) {
        drag.armed = armed;
        drag.row?.classList.toggle("armed", armed);
        if (armed) navigator.vibrate?.(8);
      }
    };
    const cancel = () => {
      if (drag) drag.armed = false;
      settle();
    };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", settle);
    el.addEventListener("pointercancel", cancel);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", settle);
      el.removeEventListener("pointercancel", cancel);
    };
  }, [chat]);
}
