import { useFocusEffect, usePathname } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Dimensions, Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "../../lib/theme";
import { ChittiImage } from "../../ui/ChittiImage";
import { T } from "../../ui/kit";
import { LivePage } from "./LivePage";
import { useScreenView } from "./screenStore";
import { useBrowserStream } from "./useBrowserStream";
import { usePictures } from "./usePictures";

function useOnScreen() {
  const ref = useRef<View>(null);
  const [visible, setVisible] = useState(false);
  useFocusEffect(
    useCallback(() => {
      const measure = () =>
        ref.current?.measureInWindow((x, y, width, height) => {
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
  return { ref, visible };
}

function BrowserPicture({ botId, itemId, visible }: { botId: string; itemId: string; visible: boolean }) {
  const { c } = useTheme();
  const { frame, message } = useBrowserStream(botId, itemId, 640, visible);
  return frame ? (
    <LivePage frame={frame} resizeMode="cover" />
  ) : (
    <T v="meta" color={c.ink3} style={{ textAlign: "center", padding: 16 }}>
      {message || "Connecting"}
    </T>
  );
}

function MacPicture({ visible }: { visible: boolean }) {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!visible) return;
    const timer = setInterval(() => setTick((n) => n + 1), 2000);
    return () => clearInterval(timer);
  }, [visible]);
  const { shown, onDrawn } = usePictures(tick, false);
  return shown.map((picture) => (
    <ChittiImage
      key={picture}
      path={`/api/screen.jpg?t=${picture}`}
      onLoad={() => onDrawn(picture)}
      style={StyleSheet.absoluteFill}
      resizeMode="cover"
      fadeDuration={0}
    />
  ));
}

export function LivePicture({
  botId,
  itemId,
  screen,
  name,
  onPress,
}: {
  botId: string;
  itemId: string;
  screen: "tab" | "desktop";
  name: string;
  onPress: () => void;
}) {
  const { c } = useTheme();
  const { ref, visible } = useOnScreen();
  const viewer = useScreenView();
  const path = usePathname();
  const fullSizeHere = viewer?.full && viewer.botId === botId && path === `/b/${botId}`;
  const live = visible && !fullSizeHere;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`See ${name}'s screen`}
      style={{ marginHorizontal: -14, marginTop: -14, marginBottom: 2 }}
    >
      <View
        ref={ref}
        collapsable={false}
        style={{
          aspectRatio: 16 / 9,
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          borderTopLeftRadius: 17,
          borderTopRightRadius: 17,
          backgroundColor: c.sunken,
        }}
      >
        {screen === "tab" ? (
          <BrowserPicture botId={botId} itemId={itemId} visible={live} />
        ) : (
          <MacPicture visible={live} />
        )}
      </View>
    </Pressable>
  );
}
