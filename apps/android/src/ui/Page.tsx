import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, {
  interpolate,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../lib/theme";
import { EdgeFade, FADE } from "./EdgeFade";
import { Round, T, usePill } from "./kit";
import { Offline } from "./Offline";
import { ScrollBy, useTypingInCard } from "./TypingBar";

const BAR = 58;
const SHRINK_FROM = 84;
const HERO_SHRINK_FROM = 216;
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
  const pill = usePill();
  const insets = useSafeAreaInsets();
  const y = useSharedValue(0);
  const scroll = useAnimatedRef<Animated.ScrollView>();
  const typing = useTypingInCard();
  const onScroll = useAnimatedScrollHandler((e) => {
    y.value = e.contentOffset.y;
  });
  const from = hero ? HERO_SHRINK_FROM : SHRINK_FROM;
  const small = useAnimatedStyle(() => ({
    opacity: interpolate(y.value, [from, from + SHRINK_OVER], [0, 1], "clamp"),
  }));
  const bar = insets.top + BAR;
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg }}>
      <Animated.ScrollView
        ref={scroll}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingTop: bar + FADE,
          paddingHorizontal: 16,
          paddingBottom: insets.bottom + 40 + (typing ? BAR : 0),
          gap: 24,
        }}
      >
        <Offline />
        {hero ?? (
          <View accessibilityRole="header" style={{ marginTop: -8, paddingHorizontal: 4, marginBottom: -6 }}>
            <T v="large">{title}</T>
          </View>
        )}
        <ScrollBy.Provider value={(dy) => scroll.current?.scrollTo({ y: Math.max(0, y.value + dy), animated: true })}>
          {children}
        </ScrollBy.Provider>
      </Animated.ScrollView>
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: bar,
          paddingTop: insets.top,
          paddingHorizontal: 12,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <EdgeFade edge="top" />
        <Round label="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}>
          <ChevronLeft size={23} color={c.ink} strokeWidth={2} style={{ marginLeft: -2 }} />
        </Round>
        <Animated.View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          style={[{ flex: 1, alignItems: "center" }, small]}
        >
          <View style={[{ paddingHorizontal: 16, paddingVertical: 7, borderRadius: 18 }, pill]}>
            <T v="sub" lines={1}>
              {title}
            </T>
          </View>
        </Animated.View>
        {aside ?? <View style={{ width: 44 }} />}
      </View>
    </KeyboardAvoidingView>
  );
}
