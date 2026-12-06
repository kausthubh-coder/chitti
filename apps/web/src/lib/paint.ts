import { useCallback, useRef } from "react";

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
  const latest = useRef(notify);
  latest.current = notify;
  return useCallback(
    (node: HTMLElement | null) => {
      if (!enabled || !node) return;
      let intersecting = false;
      let cancelPaint: (() => void) | undefined;
      const observer = new IntersectionObserver(([entry]) => {
        intersecting = entry?.isIntersecting ?? false;
        check();
      });
      function check() {
        cancelPaint?.();
        if (!intersecting || document.visibilityState !== "visible") return;
        cancelPaint = afterPaint(() => {
          if (!node?.isConnected || document.visibilityState !== "visible") return;
          observer.disconnect();
          document.removeEventListener("visibilitychange", check);
          latest.current();
        });
      }
      observer.observe(node);
      document.addEventListener("visibilitychange", check);
      return () => {
        observer.disconnect();
        document.removeEventListener("visibilitychange", check);
        cancelPaint?.();
      };
    },
    [enabled],
  );
}
