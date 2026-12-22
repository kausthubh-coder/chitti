import type { ChatItemOf } from "@chitti/core/protocol";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export type Order = { spot: { id: string; card: ChatItemOf<"card"> } | null; pins: string[]; rest: string[] };

type Place = { kind: string; top: number; face: DOMRect };

const TOP_PX = 6;
const AFTER_TOUCH_MS = 260;
const AFTER_SCROLL_MS = 180;
const MY_MOVE_MS = 2000;

const keyOf = ({ spot, pins, rest }: Order) => JSON.stringify([spot?.id, spot?.card.id, pins, rest]);
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

function rowsIn(list: HTMLElement) {
  return [...list.querySelectorAll<HTMLElement>("[data-row]")].flatMap((el) => {
    const face = el.querySelector<HTMLElement>(".av");
    return face ? [{ el, face, id: el.dataset.row!, kind: el.dataset.kind! }] : [];
  });
}

function placesIn(list: HTMLElement) {
  return new Map<string, Place>(
    rowsIn(list).map(({ el, face, id, kind }) => [
      id,
      { kind, top: el.getBoundingClientRect().top, face: face.getBoundingClientRect() },
    ]),
  );
}

function glide(list: HTMLElement, before: Map<string, Place>) {
  for (const { el, face, id, kind } of rowsIn(list)) {
    const old = before.get(id);
    if (!old) continue;
    if (old.kind === kind) {
      const by = old.top - el.getBoundingClientRect().top;
      if (Math.abs(by) > 1)
        el.animate([{ transform: `translateY(${by}px)` }, { transform: "none" }], {
          duration: 420,
          easing: "cubic-bezier(.2,.8,.2,1)",
        });
      continue;
    }
    const now = face.getBoundingClientRect();
    const from = `translate(${old.face.left - now.left}px, ${old.face.top - now.top}px) scale(${old.face.width / now.width})`;
    el.style.zIndex = "5";
    face
      .animate(
        [
          { transformOrigin: "0 0", transform: from },
          { transformOrigin: "0 0", transform: "none" },
        ],
        { duration: 480, easing: "cubic-bezier(.3,1.15,.4,1)" },
      )
      .finished.finally(() => {
        el.style.zIndex = "";
      });
    for (const part of el.querySelectorAll(":scope > *, :scope > .bot > *"))
      if (!part.contains(face))
        part.animate([{ opacity: 0 }, { opacity: 0, offset: 0.2 }, { opacity: 1 }], { duration: 340 });
  }
}

export function useSettledOrder(wanted: Order, scroll: RefObject<HTMLDivElement | null>, showing: boolean) {
  const [shown, setShown] = useState(wanted);
  const [busy, setBusy] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const mineUntil = useRef(0);
  const before = useRef<Map<string, Place> | null>(null);
  const wantedKey = keyOf(wanted);
  const late = wantedKey !== keyOf(shown);

  useEffect(() => {
    const list = scroll.current;
    setScrolled(false);
    setBusy(false);
    if (!list || !showing) return;
    let timer: ReturnType<typeof setTimeout>;
    let pressed = false;
    const settle = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => setBusy(pressed || list.scrollTop > TOP_PX), ms);
    };
    const press = () => {
      pressed = true;
      setBusy(true);
    };
    const release = () => {
      if (!pressed) return;
      pressed = false;
      settle(AFTER_TOUCH_MS);
    };
    const onScroll = () => {
      setScrolled(list.scrollTop > TOP_PX);
      if (list.scrollTop > TOP_PX) setBusy(true);
      else settle(AFTER_SCROLL_MS);
    };
    list.addEventListener("pointerdown", press, true);
    list.addEventListener("scroll", onScroll, { passive: true });
    addEventListener("pointerup", release);
    addEventListener("pointercancel", release);
    return () => {
      clearTimeout(timer);
      list.removeEventListener("pointerdown", press, true);
      list.removeEventListener("scroll", onScroll);
      removeEventListener("pointerup", release);
      removeEventListener("pointercancel", release);
    };
  }, [scroll, showing]);

  useLayoutEffect(() => {
    if (scroll.current && before.current) glide(scroll.current, before.current);
    before.current = null;
  });
  useLayoutEffect(() => {
    if (!late || (busy && Date.now() > mineUntil.current)) return;
    mineUntil.current = 0;
    before.current = scroll.current && !still() ? placesIn(scroll.current) : null;
    setShown(wanted);
  }, [late, busy, wanted, scroll]);

  const moveNow = useCallback(() => {
    mineUntil.current = Date.now() + MY_MOVE_MS;
  }, []);
  return { shown, scrolled, moveNow };
}
