import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";
import Animated, {
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../lib/theme";
import { IconButton, T } from "./kit";
import { Offline } from "./Offline";

const TITLE_GONE = 44;

export function Page({
  title,
  lead,
  hero,
  children,
}: {
  title: string;
  lead?: string;
  hero?: ReactNode;
  children: ReactNode;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const y = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    y.value = e.contentOffset.y;
  });
  const small = useAnimatedStyle(() => ({
    opacity: interpolate(y.value, [TITLE_GONE - 12, TITLE_GONE + 8], [0, 1], "clamp"),
  }));
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
      <View style={{ flexDirection: "row", alignItems: "center", height: 48, paddingHorizontal: 4 }}>
        <IconButton label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
          <ChevronLeft size={26} color={c.ink} strokeWidth={2} />
        </IconButton>
        <Animated.View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={[{ flex: 1, alignItems: "center" }, small]}
        >
          <T v="sub" lines={1}>
            {title}
          </T>
        </Animated.View>
        <View style={{ width: 48 }} />
      </View>
      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingTop: 4,
          paddingHorizontal: 16,
          paddingBottom: insets.bottom + 40,
          gap: 28,
        }}
      >
        {hero ?? (
          <View style={{ gap: 6 }}>
            <T v="large">{title}</T>
            {lead ? (
              <T color={c.ink3} style={{ fontSize: 15 }}>
                {lead}
              </T>
            ) : null}
          </View>
        )}
        {children}
      </Animated.ScrollView>
      <Offline />
    </View>
  );
}
