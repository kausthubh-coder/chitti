import { botName } from "@chitti/core/bots.logic";
import type { BotState } from "@chitti/core/protocol";
import { Video } from "lucide-react-native";
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { feel } from "../../lib/haptics";
import { getClient, useNow } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { mixHex } from "../../ui/bubble.logic";
import { T } from "../../ui/kit";

export const MEET_STRIP_HEIGHT = 58;

const minutes = (ms: number) => {
  const m = Math.max(0, Math.floor(ms / 60_000));
  return m < 1 ? "just now" : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

function RecDot() {
  const { c } = useTheme();
  const reduced = useReducedMotion();
  const fade = useSharedValue(1);
  useEffect(() => {
    if (reduced) return;
    fade.value = withRepeat(withTiming(0.35, { duration: 1200 }), -1, true);
    return () => cancelAnimation(fade);
  }, [fade, reduced]);
  const style = useAnimatedStyle(() => ({ opacity: fade.value }));
  return <Animated.View style={[{ width: 7, height: 7, borderRadius: 4, backgroundColor: c.decline }, style]} />;
}

export function MeetingStrip({ s, top }: { s: BotState; top: number }) {
  const { c } = useTheme();
  const now = useNow(15_000);
  const meeting = s.meeting;
  if (!meeting) return null;
  const name = botName(s.bot);
  const live = meeting.status === "live";
  return (
    <View
      accessibilityLabel={`${name} in Google Meet`}
      style={{
        position: "absolute",
        zIndex: 20,
        top,
        left: 14,
        right: 14,
        height: MEET_STRIP_HEIGHT,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingLeft: 10,
        paddingRight: 8,
        borderRadius: 29,
        backgroundColor: mixHex(c.bg, c[s.bot.color], 0.12),
        boxShadow: "0 6px 20px rgba(0,0,0,0.10)",
      }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: c[s.bot.color],
        }}
      >
        <Video size={18} color="#fff" strokeWidth={1.75} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <T v="label" lines={1} style={{ fontSize: 15, lineHeight: 20 }}>
          {live ? "Taking notes in Google Meet" : "Asking to join Google Meet"}
        </T>
        <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {live ? <RecDot /> : null}
          <T v="meta" color={c.ink2} style={{ fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums"] }}>
            {live ? `Captions on · ${minutes(now - meeting.at)}` : "Waiting for the host to let it in"}
          </T>
        </View>
      </View>
      <Pressable
        onPress={() => {
          feel.stop();
          getClient().send({ type: "turn.stop", botId: s.bot.id });
        }}
        accessibilityRole="button"
        accessibilityLabel={live ? `${name}: leave the meeting` : `${name}: stop joining`}
        hitSlop={6}
        style={({ pressed }) => ({
          height: 40,
          paddingHorizontal: 16,
          borderRadius: 20,
          justifyContent: "center",
          backgroundColor: c.decline,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <T v="label" color="#fff" style={{ fontSize: 14, lineHeight: 20 }}>
          {live ? "Leave" : "Cancel"}
        </T>
      </Pressable>
    </View>
  );
}
