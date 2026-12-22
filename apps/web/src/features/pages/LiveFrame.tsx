import { PageMessage, type PagePart } from "@chitti/core/protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import { useShownTheme } from "../../lib/theme";

const SANDBOX = "allow-scripts allow-popups allow-popups-to-escape-sandbox";

function useFrameSrc(pageId: string, version: number) {
  const theme = useShownTheme();
  const [src] = useState(`/api/pages/${pageId}?theme=${theme}&v=${version}`);
  return { src, theme };
}

export function PagePreview({ pageId, version, title }: { pageId: string; version: number; title: string }) {
  const { src, theme } = useFrameSrc(pageId, version);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => frame.current?.contentWindow?.postMessage({ chitti: 1, theme }, "*"), [theme]);
  return (
    <iframe ref={frame} src={src} sandbox={SANDBOX} title={title} tabIndex={-1} aria-hidden="true" loading="lazy" />
  );
}

export function LiveFrame({
  pageId,
  version,
  title,
  status,
  shown,
  picked,
  scroll,
  onScroll,
  onReady,
  onPick,
}: {
  pageId: string;
  version: number;
  title: string;
  status: string;
  shown: boolean;
  picked: boolean;
  scroll: () => number;
  onScroll: (y: number) => void;
  onReady: () => void;
  onPick: (part: Omit<PagePart, "pageId"> | null) => void;
}) {
  const { src, theme } = useFrameSrc(pageId, version);
  const frame = useRef<HTMLIFrameElement>(null);
  const post = useCallback((state: Record<string, unknown>) => {
    frame.current?.contentWindow?.postMessage({ chitti: 1, ...state }, "*");
  }, []);
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const { data } = PageMessage.safeParse(event.data);
      if (data?.type === "ready") {
        post({ theme, status, picking: true, scroll: scroll() });
        onReady();
      }
      if (data?.type === "scroll" && shown) onScroll(data.y);
      if (data?.type === "part" && shown) onPick(data.part);
    };
    addEventListener("message", listen);
    return () => removeEventListener("message", listen);
  }, [post, theme, status, scroll, onScroll, onReady, onPick, shown]);
  useEffect(() => post({ theme, status }), [post, theme, status]);
  useEffect(() => {
    if (!picked) post({ clear: true });
  }, [post, picked]);
  return (
    <iframe ref={frame} src={src} sandbox={SANDBOX} title={title} data-shown={shown || undefined} inert={!shown} />
  );
}
