import { useFocusEffect } from "expo-router";
import { Monitor } from "lucide-react-native";
import { useCallback, useRef, useState } from "react";
import { Dimensions, Image, View } from "react-native";
import { afterPaint } from "../../lib/paint";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";
import { useScreenView } from "./screenStore";
import { useBrowserStream } from "./useBrowserStream";

export function BrowserPreview({ botId }: { botId: string }) {
  const container = useRef<View>(null);
  const [visible, setVisible] = useState(false);
  const viewer = useScreenView();
  const { c } = useTheme();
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
  const { frame, message } = useBrowserStream(botId, 640, visible && viewer?.botId !== botId);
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
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 8, padding: 12 }}>
          <Monitor size={20} color={c.ink3} />
          <T color={c.ink3} style={{ textAlign: "center" }}>
            {message || "Connecting to the browser…"}
          </T>
        </View>
      )}
    </View>
  );
}
