import { type BrowserInput, BrowserMessage } from "@chitti/core/protocol";
import { useCallback, useEffect, useRef, useState } from "react";

export function useBrowserStream(botId: string, width = 640, enabled = true, holdEpoch?: number) {
  const ref = useRef<HTMLElement | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const [frame, setFrame] = useState<Extract<BrowserMessage, { type: "frame" }> | null>(null);
  const [tabs, setTabs] = useState<Extract<BrowserMessage, { type: "tabs" }>["tabs"]>([]);
  const [message, setMessage] = useState("Connecting to the browser…");
  useEffect(() => {
    if (!enabled) return;
    let visible = false;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let current: WebSocket | null = null;
    const disconnect = () => {
      if (retry) clearTimeout(retry);
      const previous = current;
      current = null;
      socket.current = null;
      previous?.close();
    };
    const update = () => {
      if (stopped || !visible || document.visibilityState !== "visible") {
        disconnect();
        return;
      }
      if (current) return;
      const ws = new WebSocket(
        `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/browser/${botId}?width=${width}`,
      );
      current = ws;
      socket.current = ws;
      ws.onopen = () => {
        if (holdEpoch) ws.send(JSON.stringify({ type: "hold", epoch: holdEpoch }));
      };
      ws.onmessage = (event) => {
        if (current !== ws) return;
        const parsed = BrowserMessage.safeParse(JSON.parse(String(event.data)));
        if (!parsed.success) return;
        const data = parsed.data;
        if (data.type === "frame") {
          setFrame(data);
          setMessage("");
        } else if (data.type === "tabs") setTabs(data.tabs);
        else {
          setMessage(data.message);
          setFrame(null);
        }
      };
      ws.onclose = () => {
        if (current !== ws) return;
        current = null;
        socket.current = null;
        setMessage("Reconnecting to the browser…");
        retry = setTimeout(update, 2000);
      };
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      update();
    });
    if (ref.current) observer.observe(ref.current);
    document.addEventListener("visibilitychange", update);
    return () => {
      stopped = true;
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
      disconnect();
    };
  }, [botId, width, enabled, holdEpoch]);
  const input = useCallback((event: BrowserInput) => {
    if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(event));
  }, []);
  return { ref, frame, tabs, message, input };
}
