import {
  BlurMask,
  Canvas,
  Group,
  LinearGradient,
  Paint,
  Path,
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
import { useGlass, useTheme } from "../lib/theme";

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

const CRITLY_FILM_LIGHT = [
  "rgba(120,190,255,0.5)",
  "rgba(190,140,255,0.45)",
  "rgba(255,140,190,0.4)",
  "rgba(255,205,130,0.4)",
  "rgba(160,235,170,0.45)",
  "rgba(120,190,255,0.5)",
];
const CRITLY_FILM_DARK = [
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

export function CritlyRim({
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
        <SweepGradient c={center} colors={dark ? CRITLY_FILM_DARK : CRITLY_FILM_LIGHT} />
      </RoundedRect>
      <RoundedRect x={x} y={y} width={width} height={height} r={r} style="stroke" strokeWidth={2.2}>
        <SweepGradient c={center} colors={glints(dark)} positions={GLINT_AT} />
      </RoundedRect>
    </Group>
  );
}

export const PLAIN_FILM_LIGHT = [
  "rgba(255,150,215,0.85)",
  "rgba(150,195,255,0.9)",
  "rgba(190,160,255,0.85)",
  "rgba(255,236,150,0.6)",
  "rgba(255,255,255,0.12)",
  "rgba(160,250,210,0.35)",
  "rgba(150,220,255,0.6)",
  "rgba(255,150,215,0.85)",
];

export const PLAIN_FILM_DARK = [
  "rgba(130,180,255,0.7)",
  "rgba(255,140,210,0.75)",
  "rgba(200,140,255,0.7)",
  "rgba(130,235,195,0.45)",
  "rgba(255,255,255,0.08)",
  "rgba(250,220,130,0.3)",
  "rgba(130,200,255,0.5)",
  "rgba(130,180,255,0.7)",
];

export function glintPath(x: number, y: number, w: number, h: number, r: number, inset: number) {
  "worklet";
  const path = Skia.PathBuilder.Make();
  const d = Math.max(0, 2 * (r - inset));
  if (d <= 0) return path.detach();
  path.addArc(Skia.XYWHRect(x + inset, y + inset, d, d), 203, 44);
  path.addArc(Skia.XYWHRect(x + w - r - (r - inset), y + h - r - (r - inset), d, d), 25, 40);
  return path.detach();
}

const CritlyFilm = memo(function CritlyFilm({ radius, dense }: { radius: number; dense: boolean }) {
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
          <CritlyRim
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

function PlainRim({ radius, edge = false }: { radius: number; edge?: boolean }) {
  const { dark } = useTheme();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const { w, h } = size;
  const r = Math.min(radius, w / 2, h / 2);
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
    >
      {w && h ? (
        <Canvas style={StyleSheet.absoluteFill}>
          <RoundedRect
            x={2}
            y={2}
            width={w - 4}
            height={h - 4}
            r={Math.max(r - 2, 0)}
            style="stroke"
            strokeWidth={3}
            color={dark ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.4)"}
          >
            <BlurMask blur={2} style="normal" />
          </RoundedRect>
          <RoundedRect
            x={2.4}
            y={2.4}
            width={w - 4.8}
            height={h - 4.8}
            r={Math.max(r - 2.4, 0)}
            style="stroke"
            strokeWidth={1.4}
            opacity={dark ? 0.42 : 0.5}
          >
            <SweepGradient c={vec(w / 2, h / 2)} colors={dark ? PLAIN_FILM_DARK : PLAIN_FILM_LIGHT} />
          </RoundedRect>
          {edge ? (
            <RoundedRect
              x={0.5}
              y={0.5}
              width={w - 1}
              height={h - 1}
              r={Math.max(r - 0.5, 0)}
              style="stroke"
              strokeWidth={1}
              color={dark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.07)"}
            />
          ) : null}
          <Path
            path={glintPath(0, 0, w, h, r, Math.min(Math.max(2.5, r * 0.22), 5))}
            style="stroke"
            strokeWidth={1.7}
            strokeCap="round"
            color={dark ? "rgba(255,255,255,0.6)" : "rgba(255,255,255,0.95)"}
          >
            <BlurMask blur={0.6} style="solid" />
          </Path>
        </Canvas>
      ) : null}
    </View>
  );
}

export function LiquidFill({
  radius,
  fill,
  dense = false,
  rim = true,
}: {
  radius: number;
  fill?: string;
  dense?: boolean;
  rim?: boolean;
}) {
  const target = useContext(BlurTarget);
  const { c, dark } = useTheme();
  const glass = useGlass();
  if (glass === "critly")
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
        <CritlyFilm radius={radius} dense={dense} />
      </View>
    );
  if (glass === "plain")
    return (
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden" }]}>
        {target ? (
          <BlurView
            blurTarget={target}
            blurMethod="dimezisBlurViewSdk31Plus"
            intensity={dark ? 34 : 26}
            tint={dark ? "dark" : "light"}
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: c.field }]} />
        )}
        <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
          <Defs>
            <RadialGradient id="milk" cx="50%" cy="48%" rx="75%" ry="70%">
              <Stop offset="0" stopColor={dark ? c.bubble2 : "#fff"} stopOpacity={fill ? 0.9 : dark ? 0.72 : 0.74} />
              <Stop offset="0.7" stopColor={dark ? c.field : "#fff"} stopOpacity={fill ? 0.82 : dark ? 0.5 : 0.4} />
              <Stop offset="1" stopColor={dark ? c.field : c.bubble} stopOpacity={fill ? 0.76 : dark ? 0.36 : 0.26} />
            </RadialGradient>
          </Defs>
          <Rect width="100%" height="100%" rx={radius} fill="url(#milk)" />
        </Svg>
        {rim ? <PlainRim radius={radius} edge /> : null}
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

const PLAIN_SQUASH: [number, number] = [1.06, 0.9];

export function useGlassPress(grow: [number, number] = [1.12, 1.05], squash: [number, number] = [1.04, 0.94]) {
  const still = useReducedMotion();
  const glass = useGlass();
  const press = useSharedValue(0);
  const [sx, sy] = glass === "critly" ? squash : glass === "plain" ? PLAIN_SQUASH : grow;
  const style = useAnimatedStyle(() => ({
    transform: [{ scaleX: 1 + (sx - 1) * press.value }, { scaleY: 1 + (sy - 1) * press.value }],
  }));
  return {
    press,
    style: still ? null : style,
    onPressIn: () => {
      press.value = withTiming(1, { duration: glass === "critly" ? 100 : 130 });
    },
    onPressOut: () => {
      press.value = withSpring(0, SETTLE);
    },
  };
}

export function GlassSheen({
  radius,
  press,
  keepSheen = false,
}: {
  radius: number;
  press?: SharedValue<number>;
  keepSheen?: boolean;
}) {
  const { dark } = useTheme();
  const glass = useGlass();
  const glow = useAnimatedStyle(() => ({ opacity: 0.6 + 0.4 * Math.max(0, press?.value ?? 0) }));
  const critlyHeld = useAnimatedStyle(() => ({ opacity: 0.45 * Math.max(0, press?.value ?? 0) }));
  const plainHeld = useAnimatedStyle(() => ({ opacity: Math.max(0, press?.value ?? 0) }));
  if (glass === "critly" && !keepSheen)
    return (
      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius }, critlyHeld]}>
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
  if (glass === "plain")
    return (
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden" }]}>
        <Animated.View style={[StyleSheet.absoluteFill, plainHeld]}>
          <Svg width="100%" height="100%">
            <Defs>
              <RadialGradient id="held" cx="50%" cy="55%" rx="60%" ry="60%">
                <Stop offset="0" stopColor="#fff" stopOpacity={dark ? 0.18 : 0.85} />
                <Stop offset="1" stopColor="#fff" stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect width="100%" height="100%" rx={radius} fill="url(#held)" />
          </Svg>
        </Animated.View>
        <PlainRim radius={radius} />
      </View>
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
  const glass = useGlass();
  const critly = glass === "critly";
  const plain = glass === "plain";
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
  const off = critly ? (dark ? "rgba(255,255,255,0.14)" : "rgba(120,120,128,0.16)") : c.line2;
  const lit = tint ?? c.ok;
  const grow = critly ? 0.6 : 0.32;
  const track = useDerivedValue(() => interpolateColor(x.value, [0, 20], [off, lit]));
  const kw = useDerivedValue(() => 28 * (1 + 0.5 * press.value) * stretch.value);
  const kh = useDerivedValue(() => 28 * (1 + grow * press.value) * (1 - (stretch.value - 1) * 0.5));
  const kx = useDerivedValue(() => PAD + 16 + x.value - kw.value / 2);
  const ky = useDerivedValue(() => PAD + 16 - kh.value / 2);
  const kr = useDerivedValue(() => kh.value / 2);
  const rest = critly ? 0.42 : plain ? (dark ? 0.16 : 0.24) : 0.96;
  const held = critly ? 0.16 : plain ? (dark ? 0.06 : 0.1) : 0.24;
  const fill = useDerivedValue(() => `rgba(255,255,255,${rest - (rest - held) * press.value})`);
  const knobCenter = useDerivedValue(() => vec(kx.value + kw.value / 2, ky.value + kh.value / 2));
  const glints = useDerivedValue(() => glintPath(kx.value, ky.value, kw.value, kh.value, kr.value, 3.2));
  const calm = plain ? 0.45 : 0;
  const shineTop = useDerivedValue(() => vec(0, ky.value));
  const shineBottom = useDerivedValue(() => vec(0, ky.value + kh.value * 0.7));
  const uniforms = useDerivedValue(() => ({
    rect: [kx.value * dpr, ky.value * dpr, kw.value * dpr, kh.value * dpr],
    radius: kr.value * dpr,
    bend: still ? 0 : (calm + (1.6 - calm) * press.value) * dpr,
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
        {plain ? (
          <>
            <RoundedRect x={kx} y={ky} width={kw} height={kh} r={kr} style="stroke" strokeWidth={1.4} opacity={0.6}>
              <SweepGradient c={knobCenter} colors={dark ? PLAIN_FILM_DARK : PLAIN_FILM_LIGHT} />
            </RoundedRect>
            <Path
              path={glints}
              style="stroke"
              strokeWidth={1.6}
              strokeCap="round"
              color={dark ? "rgba(255,255,255,0.7)" : "rgba(255,255,255,0.95)"}
            />
          </>
        ) : (
          <RoundedRect x={kx} y={ky} width={kw} height={kh} r={kr}>
            <LinearGradient
              start={shineTop}
              end={shineBottom}
              colors={[
                dark
                  ? critly
                    ? "rgba(255,255,255,0.3)"
                    : "rgba(255,255,255,0.5)"
                  : critly
                    ? "rgba(255,255,255,0.45)"
                    : "rgba(255,255,255,0.9)",
                "rgba(255,255,255,0)",
              ]}
            />
          </RoundedRect>
        )}
        {critly ? <CritlyRim x={kx} y={ky} width={kw} height={kh} r={kr} center={knobCenter} dark={dark} /> : null}
        <RoundedRect
          x={kx}
          y={ky}
          width={kw}
          height={kh}
          r={kr}
          style="stroke"
          strokeWidth={critly ? 0.5 : 1}
          color={critly ? "rgba(0,0,0,0.1)" : plain && dark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.12)"}
        />
      </Canvas>
    </Pressable>
  );
}
