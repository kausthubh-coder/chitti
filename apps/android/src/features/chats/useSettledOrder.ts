import type { ChatItemOf } from "@chitti/core/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import type { NativeScrollEvent, NativeSyntheticEvent } from "react-native";

export type Order = { spot: { id: string; card: ChatItemOf<"card"> } | null; pins: string[]; rest: string[] };

const TOP = 6;
const AFTER_TOUCH_MS = 260;
const MY_MOVE_MS = 2000;

const keyOf = ({ spot, pins, rest }: Order) => JSON.stringify([spot?.id, spot?.card.id, pins, rest]);

export function useSettledOrder(wanted: Order, showing: boolean) {
  const [shown, setShown] = useState(wanted);
  const [pressed, setPressed] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const mineUntil = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const late = keyOf(wanted) !== keyOf(shown);
  const empty = !shown.spot && !shown.pins.length && !shown.rest.length;
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (showing) setScrolled(false);
  }, [showing]);
  useEffect(() => {
    if (!late || ((pressed || scrolled) && Date.now() > mineUntil.current && !empty)) return;
    mineUntil.current = 0;
    setShown(wanted);
  }, [late, pressed, scrolled, empty, wanted]);
  const moveNow = useCallback(() => {
    mineUntil.current = Date.now() + MY_MOVE_MS;
  }, []);
  const letGo = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setPressed(false), AFTER_TOUCH_MS);
  };
  return {
    shown,
    scrolled,
    moveNow,
    touches: {
      onTouchStart: () => {
        clearTimeout(timer.current);
        setPressed(true);
      },
      onTouchEnd: letGo,
      onTouchCancel: letGo,
    },
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => setScrolled(event.nativeEvent.contentOffset.y > TOP),
  };
}
