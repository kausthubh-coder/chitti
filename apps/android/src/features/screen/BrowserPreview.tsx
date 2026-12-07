import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { Dimensions, Image, View } from "react-native";
import { afterPaint } from "../../lib/paint";
import { T } from "../../ui/kit";
import { useScreenView } from "./screenStore";
import { useBrowserStream } from "./useBrowserStream";

export function BrowserPreview({ botId }: { botId: string }) {
  const container = useRef<View>(null);
  const [visible, setVisible] = useState(false);
  const viewer = useScreenView();
  useFocusEffect(
    useCallback(() => {
      const measure = () =>
        container.current?.measureInWindow((x, y, width, height) => {
          const screen = Dimensions.get("window");
          setVisible(
            width > 0 && height > 0 && x < screen.width && y < screen.height && x + width > 0 && y + height > 0,
          );
        });
      measure();
      const timer = setInterval(measure, 750);
      return () => {
        clearInterval(timer);
        setVisible(false);
      };
    }, []),
  );
  const { frame } = useBrowserStream(botId, 640, visible && viewer?.botId !== botId);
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
