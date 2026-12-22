import { Mic, MicOff, RefreshCw, Volume2, WifiOff } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  type SharedValue,
  useAnimatedStyle,
  useFrameCallback,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { FONTS, useTheme } from "../../lib/theme";
import {
  LEVEL_STALE_MS,
  PILL_SIDE,
  pillHeight,
  pillLevel,
  pillSweep,
  type VoiceActivity,
  voiceActivity,
  type voiceDisplay,
  WAVE_RADIUS,
  waveHeights,
  waveTarget,
} from "./voiceBars.logic";

const silence = Array<number>(WAVE_RADIUS + 1).fill(0);
const PILLS = Array.from({ length: 2 * PILL_SIDE + 1 }, (_, index) => index - PILL_SIDE);

export function useVoiceMeter(live: boolean, speaking: boolean, muted: boolean, reduced: boolean) {
  const [activity, setActivity] = useState<VoiceActivity>("starting");
  const samples = useSharedValue(silence);
  const age = useSharedValue(LEVEL_STALE_MS);
  const envelopes = useSharedValue(silence);
  const phase = useSharedValue(0);
  useEffect(() => {
    let previous: VoiceActivity = "starting";
    let history: number[] = [];
    let until = 0;
    let last = 0;
    let stale: ReturnType<typeof setTimeout> | undefined;
    samples.value = silence;
    envelopes.value = silence;
    age.value = LEVEL_STALE_MS;
    setActivity("starting");
    if (!live && !speaking) return;
    const sub = ChittiNotifications?.addListener("onVoiceLevel", ({ you, bot, mic }) => {
      const input = live && !muted && mic;
      const now = Date.now();
      const next = voiceActivity(input, input ? you : 0, bot, previous, now, until);
      until = next.until;
      if (now - last >= LEVEL_STALE_MS || previous !== next.state) history = [];
      last = now;
      if (next.state !== previous) {
        previous = next.state;
        setActivity(previous);
      }
      if (!reduced) {
        const level =
          next.state === "hearing" ? waveTarget(you, 0) : next.state === "speaking" ? waveTarget(0, bot) : 0;
        if (level || history.length) {
          history = [level, ...history.slice(0, WAVE_RADIUS)];
          if (!history.some(Boolean)) history = [];
          samples.value = history;
          age.value = 0;
        }
      }
      clearTimeout(stale);
      stale = setTimeout(() => {
        previous = "starting";
        until = 0;
        setActivity("starting");
      }, 550);
    });
    return () => {
      sub?.remove();
      clearTimeout(stale);
    };
  }, [samples, envelopes, age, live, speaking, muted, reduced]);
  useFrameCallback((frame) => {
    const dt = Math.min(frame.timeSincePreviousFrame ?? 16, 64);
    if (age.value >= LEVEL_STALE_MS && !envelopes.value.some((value) => value > 0.001)) return;
    age.value += dt;
    phase.value += dt * 0.0017 * (1 + envelopes.value[0]! * 3.5);
    envelopes.value = waveHeights(age.value < LEVEL_STALE_MS ? samples.value : silence, dt, envelopes.value);
  });
  const halo = useAnimatedStyle(() => ({
    transform: [{ scale: 1 + envelopes.value[0]! * 0.16 }],
    opacity: 0.4 + envelopes.value[0]! * 0.6,
  }));
  const wash = useAnimatedStyle(() => ({ opacity: Math.min(1, envelopes.value[0]! * 1.6) }));
  return {
    activity: speaking ? ("speaking" as const) : live ? activity : ("starting" as const),
    meter: { envelopes, phase },
    halo,
    wash,
  };
}

type Meter = { envelopes: SharedValue<number[]>; phase: SharedValue<number> };

function Pill({
  position,
  meter,
  sweep,
  color,
  pending,
}: {
  position: number;
  meter: Meter;
  sweep: SharedValue<number>;
  color: string;
  pending: boolean;
}) {
  const style = useAnimatedStyle(() => {
    if (pending) {
      const lift = pillSweep(sweep.value, position);
      return { height: pillHeight(lift * 0.3), opacity: 0.3 + 0.7 * lift };
    }
    const level = pillLevel(meter.envelopes.value, position, meter.phase.value);
    return { height: pillHeight(level), opacity: 0.88 + 0.12 * level };
  });
  return <Animated.View style={[styles.pill, { backgroundColor: color }, style]} />;
}

function Pills({ meter, color, pending }: { meter: Meter; color: string; pending: boolean }) {
  const sweep = useSharedValue(0);
  const reduced = useReducedMotion();
  useEffect(() => {
    sweep.value = 0;
    if (pending && !reduced)
      sweep.value = withRepeat(withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }), -1);
    return () => cancelAnimation(sweep);
  }, [pending, reduced, sweep]);
  return (
    <View style={styles.pills} pointerEvents="none">
      {PILLS.map((position) => (
        <Pill key={position} position={position} meter={meter} sweep={sweep} color={color} pending={pending} />
      ))}
    </View>
  );
}

export function VoiceStrip({
  display,
  meter,
  color,
  retry,
}: {
  display: ReturnType<typeof voiceDisplay>;
  meter: Meter;
  color: string;
  retry: () => void;
}) {
  const { c } = useTheme();
  const { mode, label, description } = display;
  if (mode === "retry")
    return (
      <Pressable style={styles.strip} accessibilityRole="button" accessibilityLabel={description} onPress={retry}>
        <RefreshCw size={18} color={c.ink} />
        <Text style={[styles.label, { color: c.ink }]}>{label}</Text>
      </Pressable>
    );
  const Icon = mode === "speaking" ? Volume2 : mode === "micDelay" ? MicOff : mode === "networkDelay" ? WifiOff : Mic;
  return (
    <View accessible accessibilityLabel={description} accessibilityLiveRegion="polite" style={styles.strip}>
      {mode !== "pending" && mode !== "thinking" && <Icon size={18} strokeWidth={2.2} color={color} />}
      <Text numberOfLines={1} style={[styles.label, { color: mode === "pending" ? c.ink2 : c.ink }]}>
        {label}
      </Text>
      {mode !== "micDelay" && mode !== "networkDelay" && (
        <Pills meter={meter} color={color} pending={mode === "pending" || mode === "thinking"} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 },
  label: { fontFamily: FONTS.semibold, fontSize: 16, flexShrink: 1, includeFontPadding: false },
  pills: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, height: 44 },
  pill: { width: 7, borderRadius: 4 },
});
