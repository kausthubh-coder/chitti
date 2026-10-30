import {
  Canvas,
  Group,
  LinearGradient,
  Paint,
  RoundedRect,
  RuntimeShader,
  Skia,
  RadialGradient as SkiaRadial,
  SweepGradient,
  type Vector,
  vec,
} from "@shopify/react-native-skia";
import { BlurView } from "expo-blur";
import { createContext, memo, type RefObject, useContext, useEffect, useRef, useState } from "react";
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
import { useBubble, useTheme } from "../lib/theme";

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

const FILM_LIGHT = [
  "rgba(120,190,255,0.5)",
  "rgba(190,140,255,0.45)",
  "rgba(255,140,190,0.4)",
  "rgba(255,205,130,0.4)",
  "rgba(160,235,170,0.45)",
  "rgba(120,190,255,0.5)",
];
const FILM_DARK = [
  "rgba(120,190,255,0.3)",
  "rgba(190,140,255,0.27)",
  "rgba(255,140,190,0.24)",
  "rgba(255,205,130,0.24)",
  "rgba(160,235,170,0.27)",
  "rgba(120,190,255,0.3)",
];
const GLINT_AT = [0, 0.07, 0.125, 0.18, 0.56, 0.625, 0.69, 1];

function glints(dark: boolean) {
  const hi = dark ? "rgba(255,255,255,0.6)" : "rgba(255,255,255,0.95)";
  const lo = dark ? "rgba(255,255,255,0.4)" : "rgba(255,255,255,0.75)";
  const clear = "rgba(255,255,255,0)";
  return [clear, clear, lo, clear, clear, hi, clear, clear];
}

type Num = number | SharedValue<number>;

export function BubbleRim({
  x,
  y,
  width,
  height,
  r,
  center,
  dark,
}: {
  x: Num;
  y: Num;
  width: Num;
  height: Num;
  r: Num;
  center: Vector | SharedValue<Vector>;
  dark: boolean;
}) {
  return (
    <Group>
      <RoundedRect x={x} y={y} width={width} height={height} r={r} style="stroke" strokeWidth={1.4}>
        <SweepGradient c={center} colors={dark ? FILM_DARK : FILM_LIGHT} />
      </RoundedRect>
      <RoundedRect x={x} y={y} width={width} height={height} r={r} style="stroke" strokeWidth={2.2}>
        <SweepGradient c={center} colors={glints(dark)} positions={GLINT_AT} />
      </RoundedRect>
    </Group>
  );
}

const BubbleFilm = memo(function BubbleFilm({ radius, dense }: { radius: number; dense: boolean }) {
  const { dark } = useTheme();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const { w, h } = size;
  const milk = dark
    ? ["rgba(255,255,255,0.09)", "rgba(255,255,255,0.03)"]
    : dense
      ? ["rgba(255,255,255,0.9)", "rgba(255,255,255,0.68)"]
      : ["rgba(255,255,255,0.74)", "rgba(255,255,255,0.3)"];
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
    >
      {w && h ? (
        <Canvas style={StyleSheet.absoluteFill}>
          <RoundedRect x={0} y={0} width={w} height={h} r={radius}>
            <SkiaRadial c={vec(w / 2, h * 0.48)} r={Math.max(w, h) * 0.6} colors={milk} />
          </RoundedRect>
          <BubbleRim
            x={1.5}
            y={1.5}
            width={w - 3}
            height={h - 3}
            r={Math.max(radius - 1.5, 0)}
            center={vec(w / 2, h / 2)}
            dark={dark}
          />
          <RoundedRect
            x={0.25}
            y={0.25}
            width={w - 0.5}
            height={h - 0.5}
            r={radius}
            style="stroke"
            strokeWidth={0.5}
            color={dark ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.08)"}
          />
        </Canvas>
      ) : null}
    </View>
  );
});

export function LiquidFill({ radius, fill, dense = false }: { radius: number; fill?: string; dense?: boolean }) {
  const target = useContext(BlurTarget);
  const { c, dark } = useTheme();
  const bubble = useBubble();
  if (bubble)
    return (
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden" }]}>
        {target ? (
          <BlurView
            blurTarget={target}
            blurMethod="dimezisBlurViewSdk31Plus"
            intensity={dark ? 36 : 40}
            tint={dark ? "dark" : "light"}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        {dark ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: target ? `${c.field}${dense ? "cc" : "80"}` : c.field },
            ]}
          />
        ) : target ? null : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: c.field }]} />
        )}
        <BubbleFilm radius={radius} dense={dense} />
      </View>
    );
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

export function useGlassPress(grow: [number, number] = [1.12, 1.05], squash: [number, number] = [1.04, 0.94]) {
  const still = useReducedMotion();
  const bubble = useBubble();
  const swell = bubble ? squash : grow;
  const press = useSharedValue(0);
  const style = useAnimatedStyle(() => ({
    transform: [{ scaleX: 1 + (swell[0] - 1) * press.value }, { scaleY: 1 + (swell[1] - 1) * press.value }],
  }));
  return {
    press,
    style: still ? null : style,
    onPressIn: () => {
      press.value = withTiming(1, { duration: bubble ? 100 : 130 });
    },
    onPressOut: () => {
      press.value = withSpring(0, SETTLE);
    },
  };
}

export function GlassSheen({ radius, press }: { radius: number; press?: SharedValue<number> }) {
  const { dark } = useTheme();
  const bubble = useBubble();
  const glow = useAnimatedStyle(() => ({ opacity: 0.6 + 0.4 * Math.max(0, press?.value ?? 0) }));
  const held = useAnimatedStyle(() => ({ opacity: 0.45 * Math.max(0, press?.value ?? 0) }));
  if (bubble)
    return (
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius }, held]}>
        <Svg width="100%" height="100%">
          <Defs>
            <RadialGradient id="glow" cx="50%" cy="50%" rx="60%" ry="60%">
              <Stop offset="0" stopColor="#fff" stopOpacity={dark ? 0.3 : 0.9} />
              <Stop offset="1" stopColor="#fff" stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect width="100%" height="100%" rx={radius} fill="url(#glow)" />
        </Svg>
      </Animated.View>
    );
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
  const bubble = useBubble();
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
  const off = bubble ? (dark ? "rgba(255,255,255,0.14)" : "rgba(120,120,128,0.16)") : c.line2;
  const lit = tint ?? c.ok;
  const grow = bubble ? 0.6 : 0.32;
  const track = useDerivedValue(() => interpolateColor(x.value, [0, 20], [off, lit]));
  const kw = useDerivedValue(() => 28 * (1 + 0.5 * press.value) * stretch.value);
  const kh = useDerivedValue(() => 28 * (1 + grow * press.value) * (1 - (stretch.value - 1) * 0.5));
  const kx = useDerivedValue(() => PAD + 16 + x.value - kw.value / 2);
  const ky = useDerivedValue(() => PAD + 16 - kh.value / 2);
  const kr = useDerivedValue(() => kh.value / 2);
  const fill = useDerivedValue(() =>
    bubble ? `rgba(255,255,255,${0.42 - 0.26 * press.value})` : `rgba(255,255,255,${0.96 - 0.72 * press.value})`,
  );
  const knobCenter = useDerivedValue(() => vec(kx.value + kw.value / 2, ky.value + kh.value / 2));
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
            colors={[
              dark
                ? bubble
                  ? "rgba(255,255,255,0.3)"
                  : "rgba(255,255,255,0.5)"
                : bubble
                  ? "rgba(255,255,255,0.45)"
                  : "rgba(255,255,255,0.9)",
              "rgba(255,255,255,0)",
            ]}
          />
        </RoundedRect>
        {bubble ? <BubbleRim x={kx} y={ky} width={kw} height={kh} r={kr} center={knobCenter} dark={dark} /> : null}
        <RoundedRect
          x={kx}
          y={ky}
          width={kw}
          height={kh}
          r={kr}
          style="stroke"
          strokeWidth={bubble ? 0.5 : 1}
          color={bubble ? "rgba(0,0,0,0.1)" : "rgba(0,0,0,0.12)"}
        />
      </Canvas>
    </Pressable>
  );
}
