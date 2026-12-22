import { avatarFace } from "@chitti/core/avatar.logic";
import { botName } from "@chitti/core/bots.logic";
import { isUnread } from "@chitti/core/chat.logic";
import type { BotRow } from "@chitti/core/state.logic";
import { type LucideIcon, Square } from "lucide-react-native";
import { useState } from "react";
import { Modal, Pressable, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, useReducedMotion, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { GlassFace } from "../../ui/Glass";
import { T, useFloat } from "../../ui/kit";
import { type RowAction, type RowActions, stopBot } from "./rowActions";
import { ICONS } from "./SwipeRow";

export type RowRect = { x: number; y: number; width: number; height: number };

const WIDTH = 256;
const GAP = 8;

export function RowMenu({
  row,
  rect,
  actions,
  onClose,
}: {
  row: BotRow;
  rect: RowRect;
  actions: RowActions;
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
      <T v="label" style={{ flex: 1 }}>
        {label}
      </T>
      <Icon size={19} color={c.ink} strokeWidth={1.75} />
    </Pressable>
  );
  const choice = (action: RowAction | null) =>
    action
      ? item(action.label, ICONS[action.icon], async () => {
          const error = await action.run();
          if (error) setRefusal(error);
          else onClose();
        })
      : null;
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
          <Avatar bot={bot} face={avatarFace(row.state, row, isUnread(row.state))} size={rect.width} />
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
          {choice(actions.pin)}
          {refusal ? (
            <View accessibilityLiveRegion="assertive" style={{ paddingHorizontal: 14, paddingBottom: 8 }}>
              <T v="meta" color={c.need}>
                {refusal}
              </T>
            </View>
          ) : null}
          {choice(actions.read)}
          {choice(actions.hide)}
          {row.status === "work"
            ? item("Stop", Square, () => {
                stopBot(bot.id);
                onClose();
              })
            : null}
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}
