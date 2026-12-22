import { type BrowserHold, browserViewer } from "@chitti/core/browserViewer.logic";
import {
  type BrowserInput,
  BrowserMessage,
  type PageDialog,
  type PageSpot,
  SESSION_EXPIRED_CODE,
} from "@chitti/core/protocol";
import { sameSpot } from "@chitti/core/screen.logic";
import { screenTimings } from "@chitti/core/timings.logic";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { afterPaint } from "../../lib/paint";
import { client } from "../../lib/store";
import { controlLost } from "./screenStore";

type Frame = Extract<BrowserMessage, { type: "frame" }> & { drawn: () => void; socket: WebSocket };

export function useBrowserStream(
  botId: string,
  cardId: string | null,
  width = 640,
  enabled = true,
  hold?: BrowserHold,
  openedAt?: number,
  onReady?: (claimId?: string) => void,
  onKeyboard?: (open: boolean) => void,
) {
  const ref = useRef<HTMLElement | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const lease = useRef(hold);
  const viewer = useRef<ReturnType<typeof browserViewer> | null>(null);
  useLayoutEffect(() => {
    lease.current = hold;
    viewer.current?.hold(hold);
  }, [hold]);
  const keyboard = useRef(onKeyboard);
  keyboard.current = onKeyboard;
  const opening = useRef<number | undefined>(undefined);
  const image = useRef<HTMLImageElement>(null);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [focus, setFocus] = useState<PageSpot>();
  const [tabs, setTabs] = useState<Extract<BrowserMessage, { type: "tabs" }>["tabs"]>([]);
  const [dialog, setDialog] = useState<PageDialog | null>(null);
  const [message, setMessage] = useState("Connecting");
  const [tabClosed, setTabClosed] = useState(false);
  useLayoutEffect(() => {
    if (!enabled) return;
    let visible = false;
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const disconnect = () => {
      if (retry) clearTimeout(retry);
      retry = null;
      const previous = socket.current;
      socket.current = null;
      onReady?.();
      viewer.current = null;
      previous?.close();
      setFrame(null);
      setTabs([]);
      setDialog(null);
      setMessage("Connecting");
      setTabClosed(false);
    };
    const update = () => {
      if (stopped || !visible || document.visibilityState !== "visible") {
        disconnect();
        return;
      }
      if (socket.current || retry) return;
      const started = opening.current !== openedAt ? openedAt : undefined;
      opening.current = openedAt;
      const measured = screenTimings(started ?? performance.now(), () => performance.now(), client.reportTiming);
      const ws = new WebSocket(
        `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/browser/${botId}?width=${width}&ack=1${cardId ? `&card=${cardId}` : ""}`,
      );
      socket.current = ws;
      const session = browserViewer(
        (message) => {
          if (socket.current === ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
        },
        measured,
        onReady,
      );
      viewer.current = session;
      ws.onopen = () => session.hold(lease.current);
      ws.onmessage = (event) => {
        if (socket.current !== ws) return;
        const parsed = BrowserMessage.safeParse(JSON.parse(String(event.data)));
        if (!parsed.success) return;
        const data = parsed.data;
        if (data.type === "control.lost") {
          controlLost(data.claimId);
          return;
        }
        if (data.type === "keyboard") {
          keyboard.current?.(data.open);
          return;
        }
        if (data.type === "frame") {
          const spot = data.focus;
          if (spot) setFocus((seen) => (seen && sameSpot(seen, spot) ? seen : spot));
          setFrame({ ...data, drawn: session.frame(data, width <= 640), socket: ws });
          setMessage("");
          setTabClosed(false);
        } else if (data.type === "input.applied") measured.inputApplied(data.timingId);
        else if (data.type === "tabs") setTabs(data.tabs);
        else if (data.type === "dialog") {
          session.dialog(data.dialog);
          setDialog(data.dialog);
        } else {
          session.reset(data.tabClosed);
          setMessage(data.message);
          setTabClosed(Boolean(data.tabClosed));
          setFrame(null);
        }
      };
      ws.onclose = ({ code }) => {
        if (socket.current !== ws) return;
        if (code === SESSION_EXPIRED_CODE) {
          socket.current = null;
          viewer.current = null;
          return update();
        }
        disconnect();
        setMessage("Reconnecting");
        retry = setTimeout(() => {
          retry = null;
          update();
        }, 500);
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
  }, [botId, cardId, width, enabled, openedAt, onReady]);
  const input = useCallback((event: BrowserInput) => {
    if (lease.current) viewer.current?.input(event);
  }, []);
  const frameLoaded = useCallback(() => {
    const node = image.current;
    if (!frame || !node?.complete || !node.naturalWidth || node.currentSrc !== `data:image/jpeg;base64,${frame.data}`)
      return;
    return afterPaint(() => {
      if (socket.current !== frame.socket || document.visibilityState !== "visible" || !node.isConnected) return;
      if (node.currentSrc === `data:image/jpeg;base64,${frame.data}`) frame.drawn();
    });
  }, [frame]);
  useEffect(frameLoaded, [frameLoaded]);
  return {
    ref,
    frame,
    focus,
    tabs,
    dialog,
    message,
    tabClosed,
    input,
    image,
    frameLoaded,
    frameFailed: () => frame?.socket.close(),
  };
}
