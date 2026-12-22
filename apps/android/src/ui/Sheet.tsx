import { router } from "expo-router";
import { Check, X } from "lucide-react-native";
import { type ReactNode, useEffect, useRef } from "react";
import { Modal, Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import { OnSheet, useTheme } from "../lib/theme";
import { Round, T } from "./kit";
import { ScrollBy, useTypingInCard } from "./TypingBar";

export const SHEET_SLIDE_MS = 260;
const CLOSE_DISTANCE = 120;
const CLOSE_VELOCITY = 900;
const BAR_ROOM = 58;

type SheetProps = {
  title?: string;
  action?: { label: string; ready: boolean; run: () => void };
  file?: { meta: string; tools: ReactNode };
  onClose?: () => void;
  tall?: boolean;
  children: ReactNode;
};

export function Sheet({ title, action, file, onClose = () => router.back(), tall, children }: SheetProps) {
  const { c, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const drag = useSharedValue(height);
  const scroll = useRef<ScrollView>(null);
  const y = useRef(0);
  const typing = useTypingInCard();
  useEffect(() => {
    drag.value = withTiming(0, { duration: SHEET_SLIDE_MS });
  }, [drag]);
  const pull = Gesture.Pan()
    .activeOffsetY(8)
    .failOffsetX([-12, 12])
    .onUpdate((e) => {
      drag.value = Math.max(0, e.translationY);
    })
    .onEnd((e) => {
      if (e.translationY > CLOSE_DISTANCE || e.velocityY > CLOSE_VELOCITY) scheduleOnRN(onClose);
      else drag.value = withSpring(0, { damping: 28, stiffness: 320 });
    });
  const follow = useAnimatedStyle(() => ({ transform: [{ translateY: drag.value }] }));
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: "flex-end" }}>
      <Animated.View entering={FadeIn.duration(180)} style={{ position: "absolute", inset: 0 }}>
        <Pressable
          style={{ flex: 1, backgroundColor: c.scrim }}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close"
        />
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        style={[
          {
            [file || tall ? "height" : "maxHeight"]: "92%",
            flexShrink: 1,
            backgroundColor: dark ? c.field : c.bg,
            borderTopLeftRadius: 30,
            borderTopRightRadius: 30,
            overflow: "hidden",
          },
          follow,
        ]}
      >
        <GestureDetector gesture={pull}>
          {title ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingHorizontal: 16,
                paddingTop: 14,
                paddingBottom: 12,
              }}
            >
              <Round label="Close" onPress={onClose}>
                <X size={21} color={c.ink} strokeWidth={2} />
              </Round>
              <View accessibilityRole="header" style={{ flex: 1 }}>
                <T v={file ? "label" : "sub"} lines={file ? 1 : 2} style={{ textAlign: file ? "left" : "center" }}>
                  {title}
                </T>
                {file ? (
                  <T v="meta" color={c.ink3} lines={1}>
                    {file.meta}
                  </T>
                ) : null}
              </View>
              {action ? (
                <Round label={action.label} onPress={action.run} done disabled={!action.ready}>
                  <Check size={21} color={action.ready ? c.onMe : c.ink3} strokeWidth={2.25} />
                </Round>
              ) : (
                (file?.tools ?? <View style={{ width: 44 }} />)
              )}
            </View>
          ) : (
            <View
              style={{ alignItems: "center", paddingTop: 10, paddingBottom: 14 }}
              accessibilityLabel="Drag down to close"
            >
              <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: c.line2 }} />
            </View>
          )}
        </GestureDetector>
        {file ? (
          <OnSheet value={true}>{children}</OnSheet>
        ) : (
          <ScrollView
            ref={scroll}
            onScroll={(e) => {
              y.current = e.nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={16}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 2,
              paddingBottom: insets.bottom + 24 + (typing ? BAR_ROOM : 0),
              gap: 18,
            }}
          >
            <ScrollBy.Provider
              value={(dy) => scroll.current?.scrollTo({ y: Math.max(0, y.current + dy), animated: true })}
            >
              <OnSheet value={true}>{children}</OnSheet>
            </ScrollBy.Provider>
          </ScrollView>
        )}
      </Animated.View>
    </KeyboardAvoidingView>
  );
}

export function ModalSheet({ onClose, ...sheet }: SheetProps & { onClose: () => void }) {
  const { height } = useWindowDimensions();
  return (
    <Modal transparent statusBarTranslucent navigationBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={{ height }}>
        <Sheet {...sheet} onClose={onClose} />
      </GestureHandlerRootView>
    </Modal>
  );
}
