import { useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";
import { AppState, Dimensions, type View } from "react-native";

const checks = new Set<() => void>();

export function checkTimingVisibility() {
  for (const check of checks) check();
}

export function afterPaint(fn: () => void) {
  let next = 0;
  const first = requestAnimationFrame(() => {
    next = requestAnimationFrame(fn);
  });
  return () => {
    cancelAnimationFrame(first);
    cancelAnimationFrame(next);
  };
}

export function useVisibleTiming(enabled: boolean, notify: () => void) {
  const ref = useRef<View>(null);
  const latest = useRef(notify);
  latest.current = notify;
  const measure = useRef<() => void>(() => {});
  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      let active = true;
      let measured = false;
      let inFlight = false;
      const check = () => {
        const node = ref.current;
        if (!active || !node || measured || inFlight || AppState.currentState !== "active") return;
        inFlight = true;
        node.measureInWindow((x, y, width, height) => {
          inFlight = false;
          const screen = Dimensions.get("window");
          if (!active || measured || AppState.currentState !== "active") return;
          if (!width || !height || x >= screen.width || y >= screen.height || x + width <= 0 || y + height <= 0) return;
          measured = true;
          checks.delete(check);
          latest.current();
        });
      };
      measure.current = check;
      checks.add(check);
      const cancel = afterPaint(check);
      const listener = AppState.addEventListener("change", check);
      return () => {
        active = false;
        cancel();
        checks.delete(check);
        listener.remove();
      };
    }, [enabled]),
  );
  const onLayout = useCallback(() => measure.current(), []);
  return { ref, onLayout };
}
