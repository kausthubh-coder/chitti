import { BrowserMessage } from "@chitti/core/protocol";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AppState, Dimensions, Image, View } from "react-native";
import { getServer } from "../../lib/store";
import { T } from "../../ui/kit";

export function BrowserPreview({ botId }: { botId: string }) {
  const container = useRef<View>(null);
  const [src, setSrc] = useState<string | null>(null);
  useFocusEffect(
    useCallback(() => {
      let socket: WebSocket | null = null;
      let stopped = false;
      let retry: ReturnType<typeof setTimeout> | null = null;
      let visible = false;
      const update = () => {
        if (retry) clearTimeout(retry);
        if (stopped || !visible || AppState.currentState !== "active") {
          const old = socket;
          socket = null;
          old?.close();
          return;
        }
        if (socket) return;
        const ws = new WebSocket(`${getServer().replace(/^http/, "ws")}/browser/${botId}?width=640`);
        socket = ws;
        ws.onmessage = (event) => {
          const result = BrowserMessage.safeParse(JSON.parse(String(event.data)));
          if (result.success && result.data.type === "frame") setSrc(`data:image/jpeg;base64,${result.data.data}`);
        };
        ws.onclose = () => {
          if (socket !== ws) return;
          socket = null;
          retry = setTimeout(update, 2000);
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
      {src ? (
        <Image source={{ uri: src }} style={{ width: "100%", height: "100%" }} resizeMode="contain" fadeDuration={0} />
      ) : (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <T>Waiting for the browser</T>
        </View>
      )}
    </View>
  );
}
