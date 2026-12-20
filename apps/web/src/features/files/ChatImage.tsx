import { useEffect, useRef, useState } from "react";

export function ChatImage({ src, alt, onError }: { src: string; alt: string; onError?: () => void }) {
  const ref = useRef<HTMLImageElement>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const image = ref.current;
    if (!image || near) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setNear(true);
        observer.disconnect();
      },
      { rootMargin: "480px 0px" },
    );
    observer.observe(image);
    return () => observer.disconnect();
  }, [near]);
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
