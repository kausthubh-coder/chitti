import type { AvatarFace } from "@chitti/core/avatar.logic";
import type { Bot } from "@chitti/core/protocol";
import { createContext, type ReactNode, useContext, useEffect } from "react";
import { View } from "react-native";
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
import { BARS, barAge, barHeight, FULL, NO_SOUND, nextSound, type SoundHistory } from "./callSound.logic";
import { useCall } from "./callStore";

const STEP_MS = 55;
const STALE_MS = 300;

const Sound = createContext<SharedValue<SoundHistory> | null>(null);

export function CallSound({ active, children }: { active: boolean; children: ReactNode }) {
  const history = useSharedValue(NO_SOUND);
  useEffect(() => {
    if (!active) return;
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
      history.value = NO_SOUND;
    };
  }, [active, history]);
  return <Sound.Provider value={history}>{children}</Sound.Provider>;
}

function useSound() {
  const sound = useContext(Sound);
  if (!sound) throw new Error("The call's sound is shown inside CallSound.");
  return sound;
}

export function CallFace({
  bot,
  size,
  resting,
  active,
}: {
  bot: Bot;
  size: number;
  resting: AvatarFace;
  active: boolean;
}) {
  const { phase, voice, held } = useCall();
  const sound = useSound();
  const live = active && phase === "live" && !held;
  const talking = voice === "thinking" ? "thinking" : voice === "speaking" ? "speaking" : "listening";
  const face = live ? talking : active && phase === "error" ? "error" : resting;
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
      <Avatar bot={bot} face={face} size={size} />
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
    const age = barAge(i);
    const bot = sound.value.bot[age] ?? 0;
    const you = sound.value.you[age] ?? 0;
    const wave = (think.value - i / BARS + 1) % 1;
    return {
      transform: [
        { scaleY: withTiming(barHeight(i, Math.max(bot, you)) / FULL, { duration: 80, easing: Easing.linear }) },
      ],
      backgroundColor: you > bot ? mine : color,
      opacity: thinking && wave < 0.5 ? 0.3 + Math.sin(wave * 2 * Math.PI) * 0.7 : thinking ? 0.3 : 1,
    };
  });
  return <Animated.View style={[{ width: 3, height: FULL, borderRadius: 2 }, style]} />;
}

export function CallWave({ bot }: { bot: Bot }) {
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
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", height: 32 }}>
      {Array.from({ length: BARS }, (_, i) => (
        <Bar
          key={i}
          i={i}
          sound={sound}
          think={think}
          thinking={thinking && !still}
          color={c[bot.color]}
          mine={c.green}
        />
      ))}
    </View>
  );
}
