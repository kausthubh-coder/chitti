import { type BrowserInput, BrowserMessage } from "@chitti/core/protocol";
import { screenTimings } from "@chitti/core/timings.logic";
import { useCallback, useEffect, useRef, useState } from "react";

import { afterPaint } from "../../lib/paint";
import { client } from "../../lib/store";

type Frame = Extract<BrowserMessage, { type: "frame" }> & { number: number; socket: WebSocket };

export function useBrowserStream(botId: string, width = 640, enabled = true, holdEpoch?: number, openedAt?: number) {
  const ref = useRef<HTMLElement | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const epoch = useRef(holdEpoch);
  const displayed = useRef<string | null>(null);
  useEffect(() => {
    epoch.current = holdEpoch;
    const ws = socket.current;
    if (holdEpoch && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "hold", epoch: holdEpoch }));
  }, [holdEpoch]);
  const timing = useRef<ReturnType<typeof screenTimings> | null>(null);
  const opening = useRef<number | undefined>(undefined);
  const image = useRef<HTMLImageElement>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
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
      displayed.current = null;
      timing.current = null;
      previous?.close();
    };
    const update = () => {
      if (stopped || !visible || document.visibilityState !== "visible") {
        disconnect();
        return;
      }
      if (current) return;
      const started = opening.current !== openedAt ? openedAt : undefined;
      opening.current = openedAt;
      const measured = screenTimings(started ?? performance.now(), () => performance.now(), client.reportTiming);
      const ws = new WebSocket(
        `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/browser/${botId}?width=${width}&ack=1`,
      );
      current = ws;
      socket.current = ws;
      timing.current = measured;
      ws.onopen = () => {
        if (socket.current === ws && epoch.current) ws.send(JSON.stringify({ type: "hold", epoch: epoch.current }));
      };
      ws.onmessage = (event) => {
        if (current !== ws) return;
        const parsed = BrowserMessage.safeParse(JSON.parse(String(event.data)));
        if (!parsed.success) return;
        const data = parsed.data;
        if (data.type === "frame") {
          if (data.acknowledge && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "frame.received" }));
          setFrame({ ...data, number: measured.frameReceived(), socket: ws });
          setMessage("");
        } else if (data.type === "input.applied") measured.inputApplied(data.timingId);
        else if (data.type === "tabs") setTabs(data.tabs);
        else {
          setMessage(data.message);
          displayed.current = null;
          setFrame(null);
        }
      };
      ws.onclose = () => {
        if (current !== ws) return;
        current = null;
        socket.current = null;
        timing.current = null;
        displayed.current = null;
        setFrame(null);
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
  }, [botId, width, enabled, openedAt]);
  const input = useCallback((event: BrowserInput) => {
    const ws = socket.current;
    if (!epoch.current || ws?.readyState !== WebSocket.OPEN) return;
    if (event.type !== "tab" && !displayed.current) return;
    const targetId = event.type === "tab" ? event.targetId : displayed.current;
    ws.send(
      JSON.stringify({
        ...event,
        targetId,
        timingId: event.type === "hover" ? undefined : timing.current?.inputSent(),
      }),
    );
  }, []);
  const frameLoaded = useCallback(() => {
    const node = image.current;
    if (!frame || !node?.complete || !node.naturalWidth) return;
    if (socket.current === frame.socket) displayed.current = frame.targetId;
    return afterPaint(() => {
      if (socket.current !== frame.socket || document.visibilityState !== "visible" || !node.isConnected) return;
      if (node.currentSrc === `data:image/jpeg;base64,${frame.data}`) timing.current?.frameDrawn(frame.number);
    });
  }, [frame]);
  useEffect(frameLoaded, [frameLoaded]);
  return { ref, frame, tabs, message, input, image, frameLoaded };
}
