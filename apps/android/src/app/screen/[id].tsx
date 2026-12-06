import { router, useLocalSearchParams } from "expo-router";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import { getServer } from "../../lib/store";

export default function Screen() {
  const { id, mode, item, screen } = useLocalSearchParams<{
    id: string;
    mode?: string;
    item?: string;
    screen?: string;
  }>();
  const query = new URLSearchParams({
    client: "android",
    screen: screen === "desktop" ? "desktop" : "tab",
    mode: mode === "take" ? "take" : "watch",
    ...(item ? { item } : {}),
  });
  return (
    <View style={{ flex: 1, backgroundColor: "#141210" }}>
      <WebView
        source={{ uri: `${getServer()}/screen/${id}?${query}` }}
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
