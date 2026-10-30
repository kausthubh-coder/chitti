import { MORE_EMOJI, myReaction, TAPBACKS, type Talk } from "@chitti/core/chat.logic";
import { Plus, Reply } from "lucide-react-native";
import { useState } from "react";
import { Modal, Pressable, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";
import { FloatingLayer, useTheme } from "../../lib/theme";
import { GlassFace } from "../../ui/Glass";
import { T, useFloat } from "../../ui/kit";
import { Bubble, type BubbleRect } from "./Message";

const GAP = 10;
const MENU_HEIGHT = 56;

export function Tapback({
  item,
  rect,
  onReply,
  onClose,
}: {
  item: Talk;
  rect: BubbleRect;
  onReply: () => void;
  onClose: () => void;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const [more, setMore] = useState(false);
  const [barHeight, setBarHeight] = useState(0);
  const mine = item.kind === "user";
  const current = myReaction(item);
  const roomAbove = rect.y - insets.top - 12;
  const below = barHeight > 0 && roomAbove < barHeight + GAP;
  const bubbleBottom = Math.min(rect.y + rect.height, screen.height - insets.bottom - MENU_HEIGHT - GAP * 2);
  const side = mine ? { right: Math.max(12, screen.width - rect.x - rect.width) } : { left: Math.max(12, rect.x) };
  const pick = (emoji: string) => {
    feel.toggle();
    getClient().send({
      type: "chat.react",
      botId: item.botId,
      itemId: item.id,
      emoji: emoji === current ? null : emoji,
    });
    onClose();
  };
  const emoji = (e: string) => (
    <Pressable
      key={e}
      onPress={() => pick(e)}
      accessibilityRole="button"
      accessibilityLabel={e === current ? `Remove ${e}` : `React ${e}`}
      accessibilityState={{ selected: e === current }}
      style={({ pressed }) => ({
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: e === current ? c.select : pressed ? c.hover : "transparent",
        transform: [{ scale: pressed ? 1.15 : 1 }],
      })}
    >
      <T style={{ fontSize: 23, lineHeight: 28 }}>{e}</T>
    </Pressable>
  );
  return (
    <Modal
      transparent
      visible
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <Animated.View entering={FadeIn.duration(140)} style={{ flex: 1 }}>
        <Pressable
          style={{ position: "absolute", inset: 0, backgroundColor: c.scrim }}
          onPress={onClose}
          accessibilityLabel="Close"
        />
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: below ? Math.max(insets.top + 12, rect.y) : rect.y,
            left: rect.x,
            width: rect.width,
            maxHeight: bubbleBottom - rect.y,
            overflow: "hidden",
            borderRadius: 18,
          }}
        >
          <Bubble item={item} />
        </View>
        <Animated.View
          entering={ZoomIn.duration(180)}
          onLayout={(e) => setBarHeight(e.nativeEvent.layout.height)}
          accessibilityRole="toolbar"
          accessibilityLabel="React"
          style={[
            {
              position: "absolute",
              top: below ? bubbleBottom + GAP : rect.y - barHeight - GAP,
              ...side,
              opacity: barHeight ? 1 : 0,
              padding: 5,
              borderRadius: more ? 24 : 26,
              backgroundColor: c.field,
              maxWidth: screen.width - 24,
            },
            float,
          ]}
        >
          <FloatingLayer value>
            <GlassFace radius={more ? 24 : 26} dense />
          </FloatingLayer>
          <View style={{ flexDirection: "row", gap: 2 }}>
            {TAPBACKS.map(emoji)}
            <Pressable
              onPress={() => setMore((m) => !m)}
              accessibilityRole="button"
              accessibilityLabel="More emoji"
              accessibilityState={{ expanded: more }}
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: c.bubble,
              }}
            >
              <Plus size={18} color={c.ink3} strokeWidth={2} />
            </Pressable>
          </View>
          {more ? (
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                width: 7 * 42,
                gap: 2,
                marginTop: 6,
                paddingTop: 6,
                borderTopWidth: 1,
                borderTopColor: c.line,
              }}
            >
              {MORE_EMOJI.map(emoji)}
            </View>
          ) : null}
        </Animated.View>
        <Animated.View
          entering={ZoomIn.duration(180)}
          style={[
            {
              position: "absolute",
              top: below ? bubbleBottom + GAP + barHeight + GAP : bubbleBottom + GAP,
              ...side,
              width: 200,
              padding: 6,
              borderRadius: 20,
              backgroundColor: c.field,
            },
            float,
          ]}
        >
          <FloatingLayer value>
            <GlassFace radius={20} dense />
          </FloatingLayer>
          <Pressable
            onPress={() => {
              onReply();
              onClose();
            }}
            accessibilityRole="button"
            accessibilityLabel="Reply"
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              height: 44,
              paddingHorizontal: 12,
              borderRadius: 14,
              backgroundColor: pressed ? c.select : "transparent",
            })}
          >
            <Reply size={17} color={c.ink} strokeWidth={1.75} />
            <T v="label">Reply</T>
          </Pressable>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}
