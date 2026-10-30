import { router } from "expo-router";
import type { ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { FloatingLayer, useTheme } from "../../lib/theme";
import { GlassFace } from "../../ui/Glass";

const CLOSE_DISTANCE = 120;
const CLOSE_VELOCITY = 900;

export function Sheet({ children, top = false, footer }: { children: ReactNode; top?: boolean; footer?: ReactNode }) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const drag = useSharedValue(0);
  const close = () => router.back();
  const pull = Gesture.Pan()
    .enabled(!top)
    .activeOffsetY(8)
    .failOffsetX([-12, 12])
    .onUpdate((e) => {
      drag.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (e.translationY > CLOSE_DISTANCE || e.velocityY > CLOSE_VELOCITY) scheduleOnRN(close);
      else drag.value = withSpring(0, { damping: 28, stiffness: 320 });
    });
  const follow = useAnimatedStyle(() => ({ transform: [{ translateY: drag.value }] }));
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: top ? "flex-start" : "flex-end" }}>
      <Pressable
        style={{ position: "absolute", inset: 0, backgroundColor: c.scrim }}
        onPress={close}
        accessibilityLabel="Close"
      />
      <Animated.View
        style={[
          {
            backgroundColor: c.field,
            borderRadius: 28,
            borderBottomLeftRadius: top ? 28 : 0,
            borderBottomRightRadius: top ? 28 : 0,
            marginTop: top ? insets.top + 12 : 0,
            marginHorizontal: top ? 12 : 0,
            maxHeight: "86%",
            paddingBottom: top ? 8 : insets.bottom + 16,
            overflow: "hidden",
          },
          follow,
        ]}
      >
        <FloatingLayer value>
          <GlassFace radius={28} dense />
        </FloatingLayer>
        {top ? null : (
          <GestureDetector gesture={pull}>
            <View
              style={{ alignItems: "center", paddingTop: 10, paddingBottom: 14 }}
              accessibilityLabel="Drag down to close"
            >
              <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: c.line2 }} />
            </View>
          </GestureDetector>
        )}
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: top ? 0 : 24, paddingBottom: top ? 0 : 8, gap: 18 }}
        >
          {children}
        </ScrollView>
        {footer ? <View style={{ paddingHorizontal: 24, paddingTop: 12 }}>{footer}</View> : null}
      </Animated.View>
    </KeyboardAvoidingView>
  );
}
