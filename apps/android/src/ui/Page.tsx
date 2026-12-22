import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, {
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../lib/theme";
import { EdgeFade } from "./EdgeFade";
import { Round, T } from "./kit";
import { Offline } from "./Offline";

const BAR = 58;
const FADE = 14;
const SHRINK_FROM = 24;
const SHRINK_OVER = 20;

export function Page({
  title,
  aside,
  hero,
  children,
}: {
  title: string;
  aside?: ReactNode;
  hero?: ReactNode;
  children: ReactNode;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const y = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    y.value = e.contentOffset.y;
  });
  const from = hero ? 150 : SHRINK_FROM;
  const small = useAnimatedStyle(() => ({
    opacity: interpolate(y.value, [from, from + SHRINK_OVER], [0, 1], "clamp"),
  }));
  const bar = insets.top + BAR;
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg }}>
      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingTop: bar,
          paddingHorizontal: 16,
          paddingBottom: insets.bottom + 40,
          gap: 24,
        }}
      >
        <Offline />
        {hero ?? (
          <View accessibilityRole="header" style={{ paddingTop: 6, paddingHorizontal: 4, marginBottom: -6 }}>
            <T v="large">{title}</T>
          </View>
        )}
        {children}
      </Animated.ScrollView>
      <EdgeFade edge="top" height={bar + FADE} solid={bar - 4} />
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          top: insets.top,
          left: 0,
          right: 0,
          height: BAR,
          paddingHorizontal: 12,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Round label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
          <ChevronLeft size={23} color={c.ink} strokeWidth={2} style={{ marginLeft: -2 }} />
        </Round>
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
        {aside ?? <View style={{ width: 44 }} />}
      </View>
    </KeyboardAvoidingView>
  );
}
