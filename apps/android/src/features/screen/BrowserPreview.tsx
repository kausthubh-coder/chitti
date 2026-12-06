import { BrowserMessage } from "@chitti/core/protocol";
import { screenTimings } from "@chitti/core/timings.logic";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AppState, Dimensions, Image, View } from "react-native";
import { openDeviceSocket } from "../../lib/deviceTransport";
import { afterPaint } from "../../lib/paint";
import { enrollmentServer } from "../../lib/server";
import { getClient, getServer } from "../../lib/store";
import { T } from "../../ui/kit";

export function BrowserPreview({ botId }: { botId: string }) {
  const container = useRef<View>(null);
  const active = useRef<WebSocket | null>(null);
  const [frame, setFrame] = useState<{ src: string; drawn: () => void } | null>(null);
  useFocusEffect(
    useCallback(() => {
      let stopped = false;
      let retry: ReturnType<typeof setTimeout> | null = null;
      let visible = false;
      let connecting: AbortController | null = null;
      const update = async () => {
        if (stopped || !visible || AppState.currentState !== "active") {
          if (retry) clearTimeout(retry);
          retry = null;
          connecting?.abort();
          const old = active.current;
          active.current = null;
          old?.close();
          return;
        }
        if (active.current || connecting || retry) return;
        const client = getClient();
        const timing = screenTimings(performance.now(), () => performance.now(), client.reportTiming);
        const server = getServer();
        const url = `${server.replace(/^http/, "ws")}/browser/${botId}?width=640`;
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
        if (pending.signal.aborted) {
          ws.close();
          return;
        }
        active.current = ws;
        ws.onmessage = (event) => {
          const result = BrowserMessage.safeParse(JSON.parse(String(event.data)));
          if (active.current !== ws || !result.success || result.data.type !== "frame") return;
          const number = timing.frameReceived();
          setFrame({
            src: `data:image/jpeg;base64,${result.data.data}`,
            drawn: () => {
              if (active.current === ws && AppState.currentState === "active") timing.frameDrawn(number);
            },
          });
        };
        ws.onclose = () => {
          if (active.current !== ws) return;
          active.current = null;
          retry = setTimeout(() => {
            retry = null;
            void update();
          }, 2000);
        };
      };
      const measure = () =>
        container.current?.measureInWindow((x, y, width, height) => {
          const screen = Dimensions.get("window");
          visible = width > 0 && height > 0 && x < screen.width && y < screen.height && x + width > 0 && y + height > 0;
          update();
        });
      measure();
      const timer = setInterval(measure, 750);
      const listener = AppState.addEventListener("change", update);
      return () => {
        stopped = true;
        listener.remove();
        clearInterval(timer);
        update();
      };
    }, [botId]),
  );
  return (
    <View ref={container} style={{ width: "100%", aspectRatio: 16 / 10 }}>
      {frame ? (
        <Image
          source={{ uri: frame.src }}
          onLoad={() => afterPaint(frame.drawn)}
          style={{ width: "100%", height: "100%" }}
          resizeMode="contain"
          fadeDuration={0}
        />
      ) : (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <T>Waiting for the browser</T>
        </View>
      )}
    </View>
  );
}
