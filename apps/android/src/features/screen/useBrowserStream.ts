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
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { openDeviceSocket } from "../../lib/deviceTransport";
import { enrollmentServer } from "../../lib/server";
import { getClient, getServer } from "../../lib/store";
import { controlLost } from "./screenStore";

export type LiveFrame = {
  number: number;
  src: string;
  viewId?: string;
  failed: () => void;
  width: number;
  height: number;
  url: string;
  title: string;
  targetId: string;
  drawn: () => void;
};

type Tabs = Extract<BrowserMessage, { type: "tabs" }>["tabs"];

export function useBrowserStream(
  botId: string,
  cardId: string | null,
  width: number,
  enabled: boolean,
  hold?: BrowserHold,
  viewer?: { visible?: boolean; onFrame: (jpeg: string) => void; onKeyboard: (open: boolean) => void },
) {
  const active = useRef<WebSocket | null>(null);
  const pictures = useRef(0);
  const onFrame = useRef(viewer?.onFrame);
  onFrame.current = viewer?.onFrame;
  const onKeyboard = useRef(viewer?.onKeyboard);
  onKeyboard.current = viewer?.onKeyboard;
  const visible = viewer?.visible;
  const lease = useRef(hold);
  const session = useRef<ReturnType<typeof browserViewer> | null>(null);
  useLayoutEffect(() => {
    lease.current = hold;
    session.current?.hold(hold);
  }, [hold]);
  const [readyClaim, setReadyClaim] = useState<string>();
  const [frame, setFrame] = useState<LiveFrame | null>(null);
  const [focus, setFocus] = useState<PageSpot>();
  const [tabs, setTabs] = useState<Tabs>([]);
  const [dialog, setDialog] = useState<PageDialog | null>(null);
  const [message, setMessage] = useState("Connecting to the browser…");
  const [tabClosed, setTabClosed] = useState(false);
  useLayoutEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let connecting: AbortController | null = null;
    const disconnect = () => {
      if (retry) clearTimeout(retry);
      retry = null;
      connecting?.abort();
      connecting = null;
      const old = active.current;
      active.current = null;
      session.current = null;
      setReadyClaim(undefined);
      setFrame(null);
      setTabs([]);
      setDialog(null);
      setMessage("Connecting to the browser…");
      setTabClosed(false);
      old?.close();
    };
    const update = async () => {
      if (stopped || !enabled || !(visible ?? AppState.currentState === "active")) {
        disconnect();
        return;
      }
      if (active.current || connecting || retry) return;
      const client = getClient();
      const measured = screenTimings(performance.now(), () => performance.now(), client.reportTiming);
      const server = getServer();
      const url = `${server.replace(/^http/, "ws")}/browser/${botId}?width=${width}&ack=1${cardId ? `&card=${cardId}` : ""}`;
      const pending = new AbortController();
      connecting = pending;
      let ws: WebSocket;
      try {
        ws = enrollmentServer(server) ? await openDeviceSocket(server, url, pending.signal) : new WebSocket(url);
      } catch {
        if (!pending.signal.aborted)
          retry = setTimeout(() => {
            retry = null;
            void update();
          }, 2000);
        return;
      } finally {
        if (connecting === pending) connecting = null;
      }
      if (pending.signal.aborted || stopped) {
        ws.close();
        return;
      }
      active.current = ws;
      const stream = browserViewer(
        (message) => {
          if (active.current === ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
        },
        measured,
        setReadyClaim,
      );
      session.current = stream;
      if (ws.readyState === WebSocket.OPEN) stream.hold(lease.current);
      else ws.onopen = () => stream.hold(lease.current);
      ws.onmessage = (event) => {
        const result = BrowserMessage.safeParse(JSON.parse(String(event.data)));
        if (active.current !== ws || !result.success) return;
        const data = result.data;
        if (data.type === "control.lost") {
          controlLost(data.claimId);
          return;
        }
        if (data.type === "keyboard") {
          onKeyboard.current?.(data.open);
          return;
        }
        if (data.type === "frame") {
          const drawn = stream.frame(data, true);
          onFrame.current?.(data.data);

          setMessage("");
          setTabClosed(false);
          const spot = data.focus;
          if (spot) setFocus((seen) => (seen && sameSpot(seen, spot) ? seen : spot));
          setFrame({
            number: ++pictures.current,
            src: `data:image/jpeg;base64,${data.data}`,
            viewId: data.viewId,
            failed: () => ws.close(),
            width: data.width,
            height: data.height,
            url: data.url,
            title: data.title,
            targetId: data.targetId,
            drawn: () => {
              if (active.current === ws && AppState.currentState === "active") {
                drawn();
              }
            },
          });
        } else if (data.type === "tabs") setTabs(data.tabs);
        else if (data.type === "dialog") {
          stream.dialog(data.dialog);
          setDialog(data.dialog);
        } else if (data.type === "input.applied") measured.inputApplied(data.timingId);
        else {
          setMessage(data.message);
          setTabClosed(Boolean(data.tabClosed));
          stream.reset(data.tabClosed);
          setFrame(null);
        }
      };
      ws.onclose = ({ code }) => {
        if (active.current !== ws) return;
        if (code === SESSION_EXPIRED_CODE) {
          active.current = null;
          session.current = null;
          setReadyClaim(undefined);
          return void update();
        }
        disconnect();
        setMessage("Reconnecting to the browser…");
        retry = setTimeout(() => {
          retry = null;
          void update();
        }, 500);
      };
    };
    void update();
    const listener = visible === undefined ? AppState.addEventListener("change", () => void update()) : null;
    return () => {
      stopped = true;
      listener?.remove();
      disconnect();
    };
  }, [botId, cardId, width, enabled, visible]);
  const input = useCallback((event: BrowserInput) => {
    if (lease.current) session.current?.input(event);
  }, []);
  return { frame, focus, tabs, dialog, message, tabClosed, input, ready: !!hold && hold.claimId === readyClaim };
}
