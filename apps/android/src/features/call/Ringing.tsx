import { botName } from "@chitti/core/bots.logic";
import type { BotState } from "@chitti/core/protocol";
import { Phone, PhoneOff } from "lucide-react-native";
import { type ReactNode, useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { useOpenChat } from "../../lib/openChat";
import { getClient } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { T } from "../../ui/kit";
import { calls } from "./callStore";
import type { Call } from "./useCallItem";

function Wash({ color }: { color: string }) {
  const { c } = useTheme();
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <RadialGradient id="wash" cx="50%" cy="28%" rx="75%" ry="55%">
          <Stop offset="0" stopColor={color} stopOpacity={0.3} />
          <Stop offset="1" stopColor={c.bg} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={c.bg} />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#wash)" />
    </Svg>
  );
}

function Round({
  label,
  color,
  onPress,
  children,
}: {
  label: string;
  color: string;
  onPress: () => void;
  children: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{ alignItems: "center", gap: 8 }}
    >
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: 32,
          backgroundColor: color,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {children}
      </View>
      <T v="cap" color={c.ink2}>
        {label}
      </T>
    </Pressable>
  );
}

export function Ringing({ s, item }: { s: BotState; item: Call }) {
  const { c } = useTheme();
  const openChat = useOpenChat();
  const insets = useSafeAreaInsets();
  const decline = () => getClient().send({ type: "call.decline", botId: s.bot.id, callId: item.id });
  const ring = useSharedValue(0);
  useEffect(() => {
    ring.value = withRepeat(withTiming(1, { duration: 2400 }), -1, false);
  }, [ring]);
  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 0.7 + ring.value * 0.8 }],
    opacity: 0.55 * (1 - ring.value),
  }));
  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        { zIndex: 40, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 34, alignItems: "center" },
      ]}
      accessibilityViewIsModal
    >
      <Wash color={c[s.bot.color]} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Phone size={14} color={c.ink3} strokeWidth={1.75} />
        <T v="cap" color={c.ink3}>
          Chitti call
        </T>
      </View>
      <View style={{ width: 150, height: 150, alignItems: "center", justifyContent: "center", marginTop: 34 }}>
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { borderRadius: 75, borderWidth: 2, borderColor: c[s.bot.color] },
            ringStyle,
          ]}
        />
        <Avatar bot={s.bot} face="calling" size={128} />
      </View>
      <T v="head" style={{ fontSize: 30, lineHeight: 36, marginTop: 18 }}>
        {botName(s.bot)}
      </T>
      {item.reason ? (
        <T color={c.ink2} style={{ marginTop: 8, maxWidth: 260, textAlign: "center" }}>
          “{item.reason}”
        </T>
      ) : null}
      <View style={{ flex: 1 }} />
      <Pressable
        onPress={() => {
          decline();
          openChat(s.bot.id);
        }}
        style={{
          paddingHorizontal: 14,
          paddingVertical: 10,
          borderRadius: 18,
          backgroundColor: c.field,
          marginBottom: 26,
        }}
        accessibilityRole="button"
      >
        <T v="cap" color={c.ink2}>
          Text me instead
        </T>
      </Pressable>
      <View
        style={{ flexDirection: "row", justifyContent: "space-between", alignSelf: "stretch", paddingHorizontal: 48 }}
      >
        <Round label="Decline" color={c.decline} onPress={decline}>
          <PhoneOff size={26} color="#fff" strokeWidth={1.75} />
        </Round>
        <Round
          label="Answer"
          color={c.answer}
          onPress={() =>
            calls.answer(s.bot, item.id).then((ok) => {
              if (ok) openChat(s.bot.id);
            })
          }
        >
          <Phone size={26} color="#fff" strokeWidth={1.75} />
        </Round>
      </View>
    </View>
  );
}
