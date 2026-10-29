import {
  Canvas,
  Group,
  LinearGradient,
  Paint,
  RoundedRect,
  RuntimeShader,
  Skia,
  vec,
} from "@shopify/react-native-skia";
import { BlurView } from "expo-blur";
import { createContext, type RefObject, useContext, useEffect, useRef } from "react";
import { PixelRatio, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  interpolateColor,
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { feel } from "../lib/haptics";
import { useTheme } from "../lib/theme";

export const SETTLE = { stiffness: 560, damping: 26, mass: 1 };
export const GLIDE = { stiffness: 420, damping: 30, mass: 1 };

export const LENS = Skia.RuntimeEffect.Make(`
uniform shader image;
uniform float4 rect;
uniform float radius;
uniform float bend;
half4 main(float2 p) {
  float2 size = rect.zw * 0.5;
  float2 center = rect.xy + size;
  float2 q = abs(p - center) - (size - radius);
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  if (d > 0.0 || bend <= 0.0) return image.eval(p);
  float rim = clamp(1.0 + d / min(size.x, size.y), 0.0, 1.0);
  float2 toward = (p - center) / max(size, float2(1.0));
  return image.eval(p - toward * pow(rim, 3.0) * bend * 7.0);
}
`)!;

export const BlurTarget = createContext<RefObject<View | null> | null>(null);

export function LiquidFill({ radius, fill }: { radius: number; fill?: string }) {
  const target = useContext(BlurTarget);
  const { c, dark } = useTheme();
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden" }]}>
      {target ? (
        <BlurView
          blurTarget={target}
          blurMethod="dimezisBlurViewSdk31Plus"
          intensity={dark ? 36 : 44}
          tint={dark ? "dark" : "light"}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: radius,
            backgroundColor: target ? `${c.field}${fill ?? (dark ? "8c" : "99")}` : c.field,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: c.line2,
          },
        ]}
      />
    </View>
  );
}

export function useGlassPress(swell: [number, number] = [1.12, 1.05]) {
  const still = useReducedMotion();
  const press = useSharedValue(0);
  const style = useAnimatedStyle(() => ({
    transform: [{ scaleX: 1 + (swell[0] - 1) * press.value }, { scaleY: 1 + (swell[1] - 1) * press.value }],
  }));
  return {
    press,
    style: still ? null : style,
    onPressIn: () => {
      press.value = withTiming(1, { duration: 130 });
    },
    onPressOut: () => {
      press.value = withSpring(0, SETTLE);
    },
  };
}

export function GlassSheen({ radius, press }: { radius: number; press?: SharedValue<number> }) {
  const { dark } = useTheme();
  const glow = useAnimatedStyle(() => ({ opacity: 0.6 + 0.4 * Math.max(0, press?.value ?? 0) }));
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, glow]}>
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id="hi" cx="50%" cy="0%" rx="90%" ry="55%">
            <Stop offset="0" stopColor="#fff" stopOpacity={dark ? 0.16 : 0.55} />
            <Stop offset="1" stopColor="#fff" stopOpacity={0} />
          </RadialGradient>
          <RadialGradient id="lo" cx="50%" cy="104%" rx="70%" ry="40%">
            <Stop offset="0" stopColor="#fff" stopOpacity={dark ? 0.06 : 0.2} />
            <Stop offset="1" stopColor="#fff" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width="100%" height="100%" rx={radius} fill="url(#hi)" />
        <Rect width="100%" height="100%" rx={radius} fill="url(#lo)" />
      </Svg>
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: radius,
            borderWidth: 1,
            borderColor: dark ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.5)",
          },
        ]}
      />
    </Animated.View>
  );
}

const PAD = 10;

export function GlassSwitch({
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
  const { c, dark } = useTheme();
  const still = useReducedMotion();
  const dpr = PixelRatio.get();
  const x = useSharedValue(on ? 20 : 0);
  const press = useSharedValue(0);
  const stretch = useSharedValue(1);
  const shown = useRef(on);
  useEffect(() => {
    if (shown.current === on) return;
    shown.current = on;
    if (still) {
      x.value = on ? 20 : 0;
      return;
    }
    x.value = withSpring(on ? 20 : 0, GLIDE);
    stretch.value = withSequence(withTiming(1.25, { duration: 150 }), withSpring(1, SETTLE));
  }, [on, still, x, stretch]);
  const off = c.line2;
  const lit = tint ?? c.ok;
  const track = useDerivedValue(() => interpolateColor(x.value, [0, 20], [off, lit]));
  const kw = useDerivedValue(() => 28 * (1 + 0.5 * press.value) * stretch.value);
  const kh = useDerivedValue(() => 28 * (1 + 0.32 * press.value) * (1 - (stretch.value - 1) * 0.5));
  const kx = useDerivedValue(() => PAD + 16 + x.value - kw.value / 2);
  const ky = useDerivedValue(() => PAD + 16 - kh.value / 2);
  const kr = useDerivedValue(() => kh.value / 2);
  const fill = useDerivedValue(() => `rgba(255,255,255,${0.96 - 0.72 * press.value})`);
  const shineTop = useDerivedValue(() => vec(0, ky.value));
  const shineBottom = useDerivedValue(() => vec(0, ky.value + kh.value * 0.7));
  const uniforms = useDerivedValue(() => ({
    rect: [kx.value * dpr, ky.value * dpr, kw.value * dpr, kh.value * dpr],
    radius: kr.value * dpr,
    bend: still ? 0 : press.value * 1.6 * dpr,
  }));
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        onChange(!on);
      }}
      onPressIn={() => {
        if (!still) press.value = withTiming(1, { duration: 140 });
      }}
      onPressOut={() => {
        press.value = withSpring(0, SETTLE);
      }}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      hitSlop={8}
      style={{ width: 52, height: 32 }}
    >
      <Canvas
        pointerEvents="none"
        style={{ position: "absolute", left: -PAD, top: -PAD, width: 52 + 2 * PAD, height: 32 + 2 * PAD }}
      >
        <Group transform={[{ scale: 1 / dpr }]}>
          <Group
            transform={[{ scale: dpr }]}
            layer={
              <Paint>
                <RuntimeShader source={LENS} uniforms={uniforms} />
              </Paint>
            }
          >
            <RoundedRect x={PAD} y={PAD} width={52} height={32} r={16} color={track} />
          </Group>
        </Group>
        <RoundedRect x={kx} y={ky} width={kw} height={kh} r={kr} color={fill} />
        <RoundedRect x={kx} y={ky} width={kw} height={kh} r={kr}>
          <LinearGradient
            start={shineTop}
            end={shineBottom}
            colors={[dark ? "rgba(255,255,255,0.5)" : "rgba(255,255,255,0.9)", "rgba(255,255,255,0)"]}
          />
        </RoundedRect>
        <RoundedRect
          x={kx}
          y={ky}
          width={kw}
          height={kh}
          r={kr}
          style="stroke"
          strokeWidth={1}
          color="rgba(0,0,0,0.12)"
        />
      </Canvas>
    </Pressable>
  );
}
