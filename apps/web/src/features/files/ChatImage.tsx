import { type RefObject, useEffect, useRef, useState } from "react";

export function useNear(ref: RefObject<Element | null>) {
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const shown = ref.current;
    if (!shown || near) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setNear(true);
        observer.disconnect();
      },
      { rootMargin: "480px 0px" },
    );
    observer.observe(shown);
    return () => observer.disconnect();
  }, [ref, near]);
  return near;
}

export function ChatImage({ src, alt, onError }: { src: string; alt: string; onError?: () => void }) {
  const ref = useRef<HTMLImageElement>(null);
  const near = useNear(ref);
  return (
    <img
      ref={ref}
      src={near ? src : undefined}
      alt={alt}
      referrerPolicy="no-referrer"
      decoding="async"
      onError={onError}
    />
  );
}
