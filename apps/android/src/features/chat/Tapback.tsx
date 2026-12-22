import { MORE_EMOJI, myReaction, TAPBACKS, type Talk } from "@chitti/core/chat.logic";
import { ListChecks, type LucideIcon, Plus, Reply } from "lucide-react-native";
import { useState } from "react";
import { Modal, Pressable, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { T, useFloat } from "../../ui/kit";
import { Bubble, type BubbleRect } from "./Message";

const GAP = 10;
const ITEM_HEIGHT = 44;
const MENU_PADDING = 12;
const BAR_HEIGHT = 50;

function MenuItem({ icon: Icon, label, onPress }: { icon: LucideIcon; label: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        height: ITEM_HEIGHT,
        paddingHorizontal: 12,
        borderRadius: 14,
        backgroundColor: pressed ? c.select : "transparent",
      })}
    >
      <Icon size={17} color={c.ink} strokeWidth={1.75} />
      <T v="label">{label}</T>
    </Pressable>
  );
}

export function Tapback({
  item,
  rect,
  onReply,
  onDid,
  onClose,
}: {
  item: Talk;
  rect: BubbleRect;
  onReply: () => void;
  onDid: (() => void) | null;
  onClose: () => void;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const insets = useSafeAreaInsets();
  const entering = ZoomIn.duration(180);
  const screen = useWindowDimensions();
  const [more, setMore] = useState(false);
  const [barHeight, setBarHeight] = useState(BAR_HEIGHT);
  const mine = item.kind === "user";
  const current = myReaction(item);
  const roomAbove = rect.y - insets.top - 12;
  const below = roomAbove < barHeight + GAP;
  const menuHeight = MENU_PADDING + ITEM_HEIGHT * (onDid ? 2 : 1);
  const bubbleBottom = Math.min(rect.y + rect.height, screen.height - insets.bottom - menuHeight - GAP * 2);
  const bubbleTop = below ? Math.max(insets.top + 12, rect.y) : rect.y;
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
            top: bubbleTop,
            left: rect.x,
            width: rect.width,
            maxHeight: bubbleBottom - bubbleTop,
            overflow: "hidden",
            borderRadius: 18,
          }}
        >
          <Bubble item={item} last />
        </View>
        <Animated.View
          entering={entering}
          onLayout={(e) => setBarHeight(e.nativeEvent.layout.height)}
          accessibilityRole="toolbar"
          accessibilityLabel="React"
          style={[
            {
              position: "absolute",
              top: below ? bubbleBottom + GAP : rect.y - barHeight - GAP,
              ...side,
              padding: 5,
              borderRadius: more ? 24 : 26,
              backgroundColor: c.field,
              maxWidth: screen.width - 24,
            },
            float,
          ]}
        >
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
          entering={entering}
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
          <MenuItem
            icon={Reply}
            label="Reply"
            onPress={() => {
              onReply();
              onClose();
            }}
          />
          {onDid ? (
            <MenuItem
              icon={ListChecks}
              label="What it did"
              onPress={() => {
                onDid();
                onClose();
              }}
            />
          ) : null}
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}
