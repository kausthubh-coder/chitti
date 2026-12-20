import { type BrowserInput, BrowserMessage } from "@chitti/core/protocol";
import { screenTimings } from "@chitti/core/timings.logic";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { openDeviceSocket } from "../../lib/deviceTransport";
import { enrollmentServer } from "../../lib/server";
import { getClient, getServer } from "../../lib/store";

export type LiveFrame = {
  src: string;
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
  width: number,
  enabled: boolean,
  holdEpoch?: number,
  viewer?: { visible?: boolean; onFrame: (jpeg: string) => void },
) {
  const active = useRef<WebSocket | null>(null);
  const onFrame = useRef(viewer?.onFrame);
  onFrame.current = viewer?.onFrame;
  const visible = viewer?.visible;
  const epoch = useRef(holdEpoch);
  const displayed = useRef<string | null>(null);
  useEffect(() => {
    epoch.current = holdEpoch;
    const ws = active.current;
    if (holdEpoch && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "hold", epoch: holdEpoch }));
  }, [holdEpoch]);
  const timing = useRef<ReturnType<typeof screenTimings> | null>(null);
  const [frame, setFrame] = useState<LiveFrame | null>(null);
  const [tabs, setTabs] = useState<Tabs>([]);
  const [message, setMessage] = useState("Connecting to the browser…");
  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let connecting: AbortController | null = null;
    const disconnect = () => {
      if (retry) clearTimeout(retry);
      retry = null;
      connecting?.abort();
      const old = active.current;
      active.current = null;
      displayed.current = null;
      timing.current = null;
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
      const url = `${server.replace(/^http/, "ws")}/browser/${botId}?width=${width}&ack=1`;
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
        connecting = null;
      }
      if (pending.signal.aborted || stopped) {
        ws.close();
        return;
      }
      active.current = ws;
      timing.current = measured;
      const hold = () => {
        if (active.current === ws && epoch.current) ws.send(JSON.stringify({ type: "hold", epoch: epoch.current }));
      };
      if (ws.readyState === WebSocket.OPEN) hold();
      else ws.onopen = hold;
      ws.onmessage = (event) => {
        const result = BrowserMessage.safeParse(JSON.parse(String(event.data)));
        if (active.current !== ws || !result.success) return;
        const data = result.data;
        if (data.type === "frame") {
          if (data.acknowledge && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "frame.received" }));
          onFrame.current?.(data.data);
          const number = measured.frameReceived();
          setMessage("");
          setFrame({
            src: `data:image/jpeg;base64,${data.data}`,
            width: data.width,
            height: data.height,
            url: data.url,
            title: data.title,
            targetId: data.targetId,
            drawn: () => {
              if (active.current === ws && AppState.currentState === "active") {
                displayed.current = data.targetId;
                measured.frameDrawn(number);
              }
            },
          });
        } else if (data.type === "tabs") setTabs(data.tabs);
        else if (data.type === "input.applied") measured.inputApplied(data.timingId);
        else {
          setMessage(data.message);
          displayed.current = null;
          setFrame(null);
        }
      };
      ws.onclose = () => {
        if (active.current !== ws) return;
        active.current = null;
        timing.current = null;
        displayed.current = null;
        setFrame(null);
        setMessage("Reconnecting to the browser…");
        retry = setTimeout(() => {
          retry = null;
          void update();
        }, 2000);
      };
    };
    void update();
    const listener = visible === undefined ? AppState.addEventListener("change", () => void update()) : null;
    return () => {
      stopped = true;
      listener?.remove();
      disconnect();
    };
  }, [botId, width, enabled, visible]);
  const input = useCallback((event: BrowserInput) => {
    const ws = active.current;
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
  return { frame, tabs, message, input };
}
