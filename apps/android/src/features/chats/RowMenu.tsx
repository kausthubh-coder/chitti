import { avatarFace } from "@chitti/core/avatar.logic";
import { botName, isPinned } from "@chitti/core/bots.logic";
import { unreadMark } from "@chitti/core/chat.logic";
import { router } from "expo-router";
import { Info, type LucideIcon, MessageCircle, MessageSquareDot, Pin, PinOff, Square } from "lucide-react-native";
import { useState } from "react";
import { Modal, Pressable, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, useReducedMotion, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { useOrderedBots } from "../../lib/bots";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { GlassFace } from "../../ui/Glass";
import { T, useFloat } from "../../ui/kit";
import { isUnread, recordRead, setReadAt } from "./read";

export type RowRect = { x: number; y: number; width: number; height: number };

const WIDTH = 230;
const GAP = 8;

export function RowMenu({
  row,
  rect,
  onClose,
}: {
  row: ReturnType<typeof useOrderedBots>[number];
  rect: RowRect;
  onClose: () => void;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const still = useReducedMotion();
  const insets = useSafeAreaInsets();
  const screen = useWindowDimensions();
  const [refusal, setRefusal] = useState("");
  const [height, setHeight] = useState(160);
  const { bot } = row.state;
  const pinned = isPinned(bot);
  const unread = isUnread(row.state);
  const mark = unreadMark(row.state.items);
  const pin = async () => {
    const receipt = await getClient().send({ type: "bot.pin", botId: bot.id, pinned: !pinned });
    if (receipt.ok) {
      feel.commit();
      onClose();
    } else {
      feel.warn();
      setRefusal(receipt.error);
    }
  };
  const item = (label: string, Icon: LucideIcon, onPress: () => void) => (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 48,
        paddingHorizontal: 14,
        borderRadius: 14,
        backgroundColor: pressed ? c.select : "transparent",
      })}
    >
      <Icon size={19} color={c.ink} strokeWidth={1.75} />
      <T v="label">{label}</T>
    </Pressable>
  );
  const below = rect.y + rect.height + GAP;
  const fits = below + height < screen.height - insets.bottom - 12;
  const left = Math.max(12, Math.min(rect.x + rect.width / 2 - WIDTH / 2, screen.width - WIDTH - 12));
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
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ position: "absolute", left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        >
          <Avatar bot={bot} face={avatarFace(row.state, row, isUnread(row.state))} size={rect.width} dot={false} />
        </View>
        <Animated.View
          entering={still ? undefined : ZoomIn.duration(180)}
          onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
          accessibilityViewIsModal
          accessibilityLabel={botName(bot)}
          style={[
            {
              position: "absolute",
              left,
              top: fits ? below : Math.max(insets.top + 12, rect.y - height - GAP),
              width: WIDTH,
              padding: 6,
              borderRadius: 20,
              backgroundColor: c.field,
            },
            float,
          ]}
        >
          <GlassFace radius={20} />
          {item(pinned ? "Unpin" : "Pin", pinned ? PinOff : Pin, pin)}
          {refusal ? (
            <View accessibilityLiveRegion="assertive" style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
              <T v="meta" color={c.need}>
                {refusal}
              </T>
            </View>
          ) : null}
          {unread || mark !== null
            ? item(unread ? "Mark as read" : "Mark as unread", unread ? MessageCircle : MessageSquareDot, () => {
                if (unread) recordRead(bot, row.state.items.at(-1)?.at ?? 0);
                else if (mark !== null) setReadAt(bot, mark);
                feel.toggle();
                onClose();
              })
            : null}
          {item("Details", Info, () => {
            onClose();
            router.push({ pathname: "/details/[id]", params: { id: bot.id } });
          })}
          {row.status === "work"
            ? item("Stop", Square, () => {
                feel.stop();
                getClient().send({ type: "turn.stop", botId: bot.id });
                onClose();
              })
            : null}
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}
