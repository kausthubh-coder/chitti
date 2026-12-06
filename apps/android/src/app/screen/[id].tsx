import { requireNativeView } from "expo";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View, type ViewProps } from "react-native";
import { WebView } from "react-native-webview";
import { ScreenUnavailable } from "../../features/screen/ScreenUnavailable";
import { enrollmentServer } from "../../lib/server";
import { getServer } from "../../lib/store";

const NativeScreen = requireNativeView<ViewProps & { url: string; onClose: () => void; onUnavailable: () => void }>(
  "ChittiNotifications",
);

export default function Screen() {
  const { id, mode, item, screen } = useLocalSearchParams<{
    id: string;
    mode?: string;
    item?: string;
    screen?: string;
  }>();
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const query = new URLSearchParams({
    client: "android",
    screen: screen === "desktop" ? "desktop" : "tab",
    mode: mode === "take" ? "take" : "watch",
    ...(item ? { item } : {}),
  });
  const server = getServer();
  const url = `${server}/screen/${id}?${query}`;
  if (enrollmentServer(server)) {
    if (unavailable)
      return (
        <ScreenUnavailable
          botId={id}
          onRetry={() => {
            setAttempt((n) => n + 1);
            setUnavailable(false);
          }}
        />
      );
    return (
      <NativeScreen
        key={`${url}#${attempt}`}
        url={url}
        style={{ flex: 1 }}
        onClose={() => router.back()}
        onUnavailable={() => setUnavailable(true)}
      />
    );
  }
  return (
    <View style={{ flex: 1, backgroundColor: "#141210" }}>
      <WebView
        source={{ uri: url }}
        style={{ flex: 1, backgroundColor: "#141210" }}
        onMessage={(e) => {
          if (e.nativeEvent.data === "closed") router.back();
        }}
        allowsFullscreenVideo
        setSupportMultipleWindows={false}
        javaScriptEnabled
        domStorageEnabled
      />
    </View>
  );
}
