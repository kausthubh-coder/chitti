import { useEffect, useRef, useState } from "react";

export function useSnapshot(everyMs = 1500, enabled = true) {
  const ref = useRef<HTMLElement | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let visible = false;
    let stopped = false;
    let url: string | null = null;
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
    });
    if (ref.current) observer.observe(ref.current);
    const load = async () => {
      if (stopped) return;
      if (visible && document.visibilityState === "visible") {
        const res = await fetch("/api/screen.jpg", { cache: "no-store" }).catch(() => null);
        if (res?.ok) {
          const next = URL.createObjectURL(await res.blob());
          if (url) URL.revokeObjectURL(url);
          url = next;
          setSrc(next);
          setFailed(false);
        } else setFailed(true);
      }
      if (!stopped) setTimeout(load, everyMs);
    };
    setTimeout(load, 50);
    return () => {
      stopped = true;
      observer.disconnect();
      if (url) URL.revokeObjectURL(url);
    };
  }, [everyMs, enabled]);
  return { ref, src, failed };
}
