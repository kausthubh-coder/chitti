import type { Bot } from "@chitti/core/protocol";
import { createContext, type ReactNode, useContext, useEffect } from "react";
import { type LayoutChangeEvent, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { useTheme } from "../../lib/theme";
import { Avatar } from "../../ui/Avatar";
import { BARS, barHeight, NO_SOUND, nextSound, type SoundHistory } from "./callSound.logic";
import { useCall } from "./callStore";

const STEP_MS = 55;
const STALE_MS = 300;

const Sound = createContext<SharedValue<SoundHistory> | null>(null);

export function CallSound({ children }: { children: ReactNode }) {
  const history = useSharedValue(NO_SOUND);
  useEffect(() => {
    let heard = { you: 0, bot: 0, at: 0 };
    let shown = NO_SOUND;
    const levels = ChittiNotifications?.addListener("onVoiceLevel", ({ you, bot }) => {
      heard = { you, bot, at: Date.now() };
    });
    const timer = setInterval(() => {
      const live = Date.now() - heard.at < STALE_MS;
      const next = nextSound(shown, live ? heard : { you: 0, bot: 0 });
      if (next === shown) return;
      shown = next;
      history.value = next;
    }, STEP_MS);
    return () => {
      levels?.remove();
      clearInterval(timer);
    };
  }, [history]);
  return <Sound.Provider value={history}>{children}</Sound.Provider>;
}

function useSound() {
  const sound = useContext(Sound);
  if (!sound) throw new Error("The call's sound is shown inside CallSound.");
  return sound;
}

export function CallFace({ bot, size }: { bot: Bot; size: number }) {
  const { phase, voice, held } = useCall();
  const sound = useSound();
  const talking = voice === "thinking" ? "thinking" : voice === "speaking" ? "speaking" : "listening";
  const face = phase === "error" ? "error" : phase === "connecting" || held ? "resting" : talking;
  const style = useAnimatedStyle(() => {
    const level = sound.value.bot[0] ?? 0;
    return {
      transform: [
        { scaleX: withTiming(1 + level * 0.1, { duration: 80 }) },
        { scaleY: withTiming(1 - level * 0.05, { duration: 80 }) },
      ],
    };
  });
  return (
    <Animated.View style={style}>
      <Avatar bot={bot} face={face} size={size} dot={false} />
    </Animated.View>
  );
}

function Bar({
  i,
  sound,
  think,
  thinking,
  color,
  mine,
}: {
  i: number;
  sound: SharedValue<SoundHistory>;
  think: SharedValue<number>;
  thinking: boolean;
  color: string;
  mine: string;
}) {
  const style = useAnimatedStyle(() => {
    const bot = sound.value.bot[i] ?? 0;
    const you = sound.value.you[BARS - 1 - i] ?? 0;
    const wave = (think.value - i / BARS + 1) % 1;
    return {
      height: withTiming(barHeight(i, Math.max(bot, you)), { duration: 80, easing: Easing.linear }),
      backgroundColor: you > bot ? mine : color,
      opacity: thinking && wave < 0.5 ? 0.3 + Math.sin(wave * 2 * Math.PI) * 0.7 : thinking ? 0.3 : 1,
    };
  });
  return <Animated.View style={[{ width: 3, borderRadius: 2 }, style]} />;
}

export function CallBars({ bot, onLayout }: { bot: Bot; onLayout?: (e: LayoutChangeEvent) => void }) {
  const { c } = useTheme();
  const { voice } = useCall();
  const sound = useSound();
  const still = useReducedMotion();
  const think = useSharedValue(0);
  const thinking = voice === "thinking";
  useEffect(() => {
    think.value = 0;
    if (thinking && !still) think.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.linear }), -1);
    return () => cancelAnimation(think);
  }, [thinking, still, think]);
  return (
    <View
      onLayout={onLayout}
      style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: 32 }}
    >
      {Array.from({ length: BARS }, (_, i) => (
        <Bar
          key={i}
          i={i}
          sound={sound}
          think={think}
          thinking={thinking && !still}
          color={c[bot.color]}
          mine={c.ink3}
        />
      ))}
    </View>
  );
}
