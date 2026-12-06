import { requireNativeView } from "expo";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View, type ViewProps } from "react-native";
import { WebView } from "react-native-webview";
import { usesDeviceLogin } from "../../lib/server";
import { getServer } from "../../lib/store";
import { Button } from "../../ui/kit";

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
  const query = new URLSearchParams({
    client: "android",
    screen: screen === "desktop" ? "desktop" : "tab",
    mode: mode === "take" ? "take" : "watch",
    ...(item ? { item } : {}),
  });
  const server = getServer();
  const url = `${server}/screen/${id}?${query}`;
  if (usesDeviceLogin(server)) {
    if (unavailable) return <Button title="Couldn’t open the screen. Go back" onPress={() => router.back()} />;
    return (
      <NativeScreen
        key={url}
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
