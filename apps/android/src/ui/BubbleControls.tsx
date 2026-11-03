import { Canvas, Group, Paint, RoundedRect, RuntimeShader, Shadow } from "@shopify/react-native-skia";
import { useEffect, useRef } from "react";
import { PixelRatio, Pressable } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import {
  runOnJS,
  type SharedValue,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { feel } from "../lib/haptics";
import { useBubbles, useTheme } from "../lib/theme";
import { knobOptics } from "./bubble.logic";
import { GLIDE, KNOB_PRESS, LENS_FX, lensUniforms, SETTLE } from "./lens";
import { SoapPaint, soapAssets, useSoapMotion, useSoapUniforms } from "./soap/SoapFilm";
import { wobbleFor } from "./soap/soap.logic";

const SWITCH_W = 64;
const SWITCH_H = 28;
const THUMB_W = 38;
const THUMB_H = 24;
const INSET = 2;
const TRAVEL = SWITCH_W - THUMB_W - INSET * 2;
const BLEED = 16;
const OPTICS = knobOptics(THUMB_H);
const THUMB_BODY = "rgba(255,255,255,0.97)";

function rubber(value: number, low: number, high: number) {
  "worklet";
  if (value < low) return low - (low - value) * 0.35;
  if (value > high) return high + (value - high) * 0.35;
  return value;
}

function useThumb(x: { value: number }, track: { y: number }, tint: string) {
  const dpr = PixelRatio.get();
  const wobble = useSharedValue(wobbleFor("thumb", THUMB_H / 2, 1));
  const motion = useSoapMotion(wobble);
  const press = useSharedValue(0);
  const stretch = useSharedValue(0);
  const box = useDerivedValue(() => {
    const scaleX = 1 + 0.55 * press.value + stretch.value;
    const scaleY = 1 + 0.6 * press.value - stretch.value * 0.55;
    const w = THUMB_W * scaleX;
    const h = THUMB_H * scaleY;
    return { x: BLEED + INSET + x.value + (THUMB_W - w) / 2, y: track.y + (THUMB_H - h) / 2, w, h };
  });
  const uniforms = useSoapUniforms({ look: "thumb", box, corner: 999, motion, tint, seed: 11, held: press });
  const lens = useDerivedValue(() => {
    const b = box.value;
    const u = lensUniforms(b.x, b.y, b.w, b.h, b.h / 2, OPTICS, dpr);
    const k = Math.min(1, Math.max(0, press.value));
    return { ...u, gain: u.gain * k, zoom: u.zoom * k };
  });
  return { press, stretch, motion, uniforms, lens, dpr, box };
}

export function BubbleSwitch({
  on,
  label,
  tint,
  onChange,
}: {
  on: boolean;
  label: string;
  tint?: string;
  onChange: (on: boolean) => void;
}) {
  const { c } = useTheme();
  const bubbles = useBubbles() && !!soapAssets();
  const still = useReducedMotion();
  const x = useSharedValue(on ? TRAVEL : 0);
  const shownOn = useSharedValue(on ? 1 : 0);
  const from = useSharedValue(0);
  const shown = useRef(on);
  const thumb = useThumb(x, { y: BLEED + INSET }, THUMB_BODY);
  const { press, stretch, motion } = thumb;

  useEffect(() => {
    if (shown.current === on) return;
    shown.current = on;
    shownOn.value = on ? 1 : 0;
    if (still) {
      x.value = on ? TRAVEL : 0;
      return;
    }
    x.value = withSpring(on ? TRAVEL : 0, GLIDE);
    press.value = withSequence(withTiming(1, { duration: 120 }), withSpring(0, KNOB_PRESS));
    motion.kick(0.6, 0);
  }, [on, still, x, shownOn, press, motion]);

  const commit = (next: boolean) => {
    if (next === shown.current) return;
    feel.toggle();
    onChange(next);
  };
  const pan = Gesture.Pan()
    .activeOffsetX([-4, 4])
    .failOffsetY([-12, 12])
    .onStart(() => {
      from.value = x.value;
      if (!still) press.value = withTiming(1, { duration: 120 });
    })
    .onUpdate((e) => {
      const next = rubber(from.value + e.translationX, 0, TRAVEL);
      x.value = next;
      shownOn.value = next > TRAVEL / 2 ? 1 : 0;
      if (!still) stretch.value = withSpring(Math.min(0.22, (Math.abs(e.velocityX) / 1000) * 0.1), SETTLE);
    })
    .onEnd(() => {
      const next = x.value > TRAVEL / 2;
      shownOn.value = next ? 1 : 0;
      x.value = withSpring(next ? TRAVEL : 0, GLIDE);
      stretch.value = withSpring(0, SETTLE);
      press.value = withSpring(0, KNOB_PRESS);
      motion.press(false);
      runOnJS(commit)(next);
    });

  const fillW = useDerivedValue(() => {
    const center = x.value + INSET + THUMB_W / 2;
    const rest = shownOn.value ? SWITCH_W : 0;
    return rest + (center - rest) * Math.min(1, Math.max(0, press.value));
  });

  return (
    <GestureDetector gesture={pan}>
      <Pressable
        onPress={() => {
          feel.toggle();
          onChange(!on);
        }}
        onPressIn={() => {
          if (!still) press.value = withTiming(1, { duration: 140 });
          motion.press(true);
        }}
        onPressOut={() => {
          press.value = withSpring(0, KNOB_PRESS);
          motion.press(false);
        }}
        accessibilityRole="switch"
        accessibilityState={{ checked: on }}
        accessibilityLabel={label}
        hitSlop={8}
        style={{ width: SWITCH_W, height: SWITCH_H }}
      >
        <Canvas
          pointerEvents="none"
          style={{
            position: "absolute",
            left: -BLEED,
            top: -BLEED,
            width: SWITCH_W + BLEED * 2,
            height: SWITCH_H + BLEED * 2,
          }}
        >
          <Group transform={[{ scale: 1 / thumb.dpr }]}>
            <Group
              transform={[{ scale: thumb.dpr }]}
              layer={
                <Paint>
                  <RuntimeShader source={LENS_FX} uniforms={thumb.lens} />
                </Paint>
              }
            >
              <RoundedRect x={BLEED} y={BLEED} width={SWITCH_W} height={SWITCH_H} r={SWITCH_H / 2} color={c.line2} />
              <RoundedRect x={BLEED} y={BLEED} width={fillW} height={SWITCH_H} r={SWITCH_H / 2} color={tint ?? c.ok} />
            </Group>
          </Group>
          <ThumbShadow box={thumb.box} />
          {bubbles ? (
            <SoapPaint
              x={0}
              y={0}
              width={SWITCH_W + BLEED * 2}
              height={SWITCH_H + BLEED * 2}
              uniforms={thumb.uniforms}
            />
          ) : (
            <PlainThumb box={thumb.box} />
          )}
        </Canvas>
      </Pressable>
    </GestureDetector>
  );
}

export function ThumbShadow({ box }: { box: SharedValue<{ x: number; y: number; w: number; h: number }> }) {
  const x = useDerivedValue(() => box.value.x);
  const y = useDerivedValue(() => box.value.y);
  const w = useDerivedValue(() => box.value.w);
  const h = useDerivedValue(() => box.value.h);
  const r = useDerivedValue(() => box.value.h / 2);
  return (
    <RoundedRect x={x} y={y} width={w} height={h} r={r} color="#000">
      <Shadow dx={0} dy={1} blur={3} color="rgba(0,0,0,0.28)" shadowOnly />
    </RoundedRect>
  );
}

function PlainThumb({ box }: { box: SharedValue<{ x: number; y: number; w: number; h: number }> }) {
  const x = useDerivedValue(() => box.value.x);
  const y = useDerivedValue(() => box.value.y);
  const w = useDerivedValue(() => box.value.w);
  const h = useDerivedValue(() => box.value.h);
  return <RoundedRect x={x} y={y} width={w} height={h} r={999} color="#fff" />;
}
