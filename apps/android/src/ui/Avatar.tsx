import type { BotStatus } from "@chitti/core/bots.logic";
import type { Bot, BotColor } from "@chitti/core/protocol";
import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Ellipse, G, Path } from "react-native-svg";
import { useTheme } from "../lib/theme";

const BLOBS = [
  "M12 1.8c5.6 0 10.2 3.9 10.2 10.1 0 6.1-4.4 10.3-10.2 10.3S1.8 18 1.8 11.9C1.8 5.7 6.4 1.8 12 1.8z",
  "M12.6 2c5.2.3 9.6 4.6 9.4 10.4-.2 5.6-4.6 9.8-10.3 9.6C6 21.8 1.8 17.6 2 11.8 2.2 6 6.9 1.7 12.6 2z",
  "M11.4 2.2c6-.6 10.9 3.6 10.6 9.6-.3 6-4.6 10.4-10.5 10.2C5.8 21.8 2 17.8 2 12.2 2 6.9 5.9 2.8 11.4 2.2z",
];
const W = "#fff";
const P = "#17140f";

function Eyes({ status, blink }: { status: BotStatus; blink: boolean }) {
  if (status === "done")
    return (
      <Path
        d="M6.6 12q2.2-2.8 4.4 0M13 12q2.2-2.8 4.4 0"
        stroke={P}
        strokeWidth={1.6}
        fill="none"
        strokeLinecap="round"
      />
    );
  if (blink) return <Path d="M6.4 11h4.8M12.8 11h4.8" stroke={P} strokeWidth={1.4} strokeLinecap="round" />;
  if (status === "work")
    return (
      <G>
        <Ellipse cx={8.8} cy={11} rx={2.2} ry={2.7} fill={W} />
        <Ellipse cx={15.2} cy={11} rx={2.2} ry={2.7} fill={W} />
        <Circle cx={9.8} cy={11.4} r={1.15} fill={P} />
        <Circle cx={16.2} cy={11.4} r={1.15} fill={P} />
      </G>
    );
  return (
    <G>
      <Circle cx={8.6} cy={10.6} r={2.9} fill={W} />
      <Circle cx={15.4} cy={10.6} r={2.9} fill={W} />
      <Circle cx={8.6} cy={10.6} r={1.5} fill={P} />
      <Circle cx={15.4} cy={10.6} r={1.5} fill={P} />
    </G>
  );
}

export function BlobFace({
  blob,
  color,
  status,
  size,
  delay,
}: {
  blob: number;
  color: BotColor;
  status: BotStatus;
  size: number;
  delay: number;
}) {
  const { c } = useTheme();
  const y = useSharedValue(0);
  const sx = useSharedValue(1);
  const r = useSharedValue(0);
  const [blink, setBlink] = useState(false);

  useEffect(() => {
    const ease = Easing.inOut(Easing.sin);
    if (status === "work") {
      y.value = withDelay(
        delay,
        withRepeat(
          withSequence(
            withTiming(-1.2, { duration: 350, easing: ease }),
            withTiming(0, { duration: 350, easing: ease }),
          ),
          -1,
        ),
      );
      r.value = withDelay(
        delay,
        withRepeat(
          withSequence(
            withTiming(-4, { duration: 350 }),
            withTiming(4, { duration: 700 }),
            withTiming(0, { duration: 350 }),
          ),
          -1,
        ),
      );
      sx.value = 1;
    } else if (status === "need") {
      y.value = withDelay(
        delay,
        withRepeat(
          withSequence(
            withTiming(0, { duration: 1800 }),
            withTiming(0, { duration: 160 }),
            withTiming(-3.5, { duration: 200, easing: ease }),
            withTiming(0, { duration: 200, easing: ease }),
          ),
          -1,
        ),
      );
      sx.value = withDelay(
        delay,
        withRepeat(
          withSequence(
            withTiming(1, { duration: 1800 }),
            withTiming(1.08, { duration: 160 }),
            withTiming(0.95, { duration: 200 }),
            withTiming(1, { duration: 200 }),
          ),
          -1,
        ),
      );
      r.value = 0;
    } else {
      y.value = 0;
      r.value = 0;
      sx.value = withDelay(
        delay,
        withRepeat(
          withSequence(
            withTiming(1.035, { duration: 2100, easing: ease }),
            withTiming(1, { duration: 2100, easing: ease }),
          ),
          -1,
        ),
      );
    }
  }, [status, delay, y, sx, r]);

  useEffect(() => {
    if (status === "done") return;
    const t = setInterval(() => {
      setBlink(true);
      setTimeout(() => setBlink(false), 140);
    }, 5200 + delay);
    return () => clearInterval(t);
  }, [status, delay]);

  const body = useAnimatedStyle(() => ({
    transform: [
      { translateY: (y.value * size) / 24 },
      { rotate: `${r.value}deg` },
      { scaleX: sx.value },
      { scaleY: 2 - sx.value },
    ],
  }));
  return (
    <Animated.View style={[{ width: size, height: size, transformOrigin: "50% 100%" }, body]}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Path d={BLOBS[blob] ?? BLOBS[0]!} fill={c[color]} />
        <Eyes status={status} blink={blink} />
      </Svg>
    </Animated.View>
  );
}

export function Avatar({
  bot,
  status,
  size = 40,
  dot = true,
  ring,
}: {
  bot: Bot;
  status: BotStatus;
  size?: number;
  dot?: boolean;
  ring?: string;
}) {
  const { c } = useTheme();
  const dotSize = Math.max(10, size * 0.28);
  return (
    <View style={{ width: size, height: size }} accessible={false}>
      <BlobFace
        blob={bot.blob}
        color={bot.color}
        status={status}
        size={size}
        delay={(bot.id.charCodeAt(0) % 7) * 300}
      />
      {dot && status !== "done" ? (
        <View
          style={{
            position: "absolute",
            right: -1,
            bottom: -1,
            width: dotSize,
            height: dotSize,
            borderRadius: dotSize / 2,
            backgroundColor: status === "need" ? c.need : c.ok,
            borderWidth: 2.5,
            borderColor: ring ?? c.bg,
          }}
        />
      ) : null}
    </View>
  );
}
