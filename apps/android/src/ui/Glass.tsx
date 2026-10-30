import {
  Canvas,
  Group,
  LinearGradient,
  Paint,
  RoundedRect,
  RuntimeShader,
  Shader,
  Skia,
  RadialGradient as SkiaRadial,
  Rect as SkiaRect,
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
import { GlassBackdrop } from "../../modules/chitti-glass";
import { feel } from "../lib/haptics";
import { useGlass, useTheme } from "../lib/theme";
import {
  argb,
  BUBBLE_RIM,
  BUBBLE_RIM_DARK,
  CLEAR,
  fitOptics,
  knobOptics,
  type Optics,
  REGULAR,
  type Rim,
} from "./bubble.logic";

export const SETTLE = { stiffness: 560, damping: 26, mass: 1 };
export const GLIDE = { stiffness: 420, damping: 30, mass: 1 };
export const KNOB_PRESS = { stiffness: 560, damping: 28.4, mass: 1 };

const EDGE_SKSL = `
float4 edge(float2 p, float4 rect, float radius) {
  float2 size = rect.zw * 0.5;
  float2 v = p - (rect.xy + size);
  float r = min(radius, min(size.x, size.y));
  float2 q = abs(v) - (size - r);
  float2 s = float2(v.x < 0.0 ? -1.0 : 1.0, v.y < 0.0 ? -1.0 : 1.0);
  if (q.x > 0.0 && q.y > 0.0) return float4(length(q) - r, normalize(q) * s, 0.0);
  if (q.x > q.y) return float4(q.x - r, s.x, 0.0, 0.0);
  return float4(q.y - r, 0.0, s.y, 0.0);
}
`;

export const LENS_FX = Skia.RuntimeEffect.Make(`
uniform shader image;
uniform float4 rect;
uniform float radius;
uniform float bezel;
uniform float thickness;
uniform float ior;
uniform float curve;
uniform float gain;
uniform float zoom;
uniform float split;
${EDGE_SKSL}
float bendAt(float t) {
  float u = 1.0 - t;
  float height = 1.0 - pow(u, curve);
  float slope = curve * pow(u, curve - 1.0);
  float incidence = atan(thickness / bezel * slope);
  float refracted = asin(sin(incidence) / ior);
  return (height * thickness + thickness * 0.5) * tan(incidence - refracted);
}
half4 main(float2 p) {
  float4 e = edge(p, rect, radius);
  if (e.x > 0.0 || (gain <= 0.0 && zoom <= 0.0)) return image.eval(p);
  float t = clamp(-e.x / bezel, 0.0, 1.0);
  float2 off = -e.yz * bendAt(t) * gain - (p - rect.xy - rect.zw * 0.5) * zoom;
  half4 mid = image.eval(p + off);
  if (split <= 0.0) return mid;
  half red = image.eval(p + off * (1.0 - split)).r;
  half blue = image.eval(p + off * (1.0 + split)).b;
  return half4(red, mid.g, blue, mid.a);
}
`)!;

const RIM_FX = Skia.RuntimeEffect.Make(`
uniform float4 rect;
uniform float radius;
uniform float bezel;
uniform float light;
uniform float outline;
uniform float iridescence;
uniform float rimGlow;
uniform float glints;
uniform float spec;
${EDGE_SKSL}
float4 over(float4 acc, float3 c, float a) {
  a = clamp(a, 0.0, 1.0);
  return float4(c * a + acc.rgb * (1.0 - a), a + acc.a * (1.0 - a));
}
float3 film(float h) {
  h = mod(h, 360.0) / 60.0;
  float x = 1.0 - abs(mod(h, 2.0) - 1.0);
  float3 c = h < 1.0 ? float3(1.0, x, 0.0) : h < 2.0 ? float3(x, 1.0, 0.0) : h < 3.0 ? float3(0.0, 1.0, x)
    : h < 4.0 ? float3(0.0, x, 1.0) : h < 5.0 ? float3(x, 0.0, 1.0) : float3(1.0, 0.0, x);
  return c * 0.76 + 0.24;
}
float near(float ang, float target) {
  float d = atan(sin(ang - target), cos(ang - target));
  return exp(-(d / 0.38) * (d / 0.38));
}
half4 main(float2 p) {
  float4 g = edge(p, rect, radius);
  float e = -g.x;
  if (e < 0.0 || e > bezel) return half4(0.0);
  float2 l = float2(cos(light), sin(light));
  float facing = dot(g.yz, l);
  float front = max(facing, 0.0);
  float back = max(-facing, 0.0);
  float ang = atan(g.z, g.y);
  float4 acc = float4(0.0);
  acc = over(acc, float3(0.0), outline * exp(-e / 0.7) * (0.5 + 0.5 * back));
  float ringAt = min(2.6, bezel * 0.22);
  float ringW = max(1.1, bezel * 0.1);
  float ring = exp(-((e - ringAt) / ringW) * ((e - ringAt) / ringW));
  float hue = degrees(ang) * 2.0 + e * 30.0 + 200.0;
  acc = over(acc, film(hue), iridescence * 0.55 * ring * (0.25 + 0.75 * pow(back, 0.8) + 0.25 * (1.0 - abs(facing))));
  float band = exp(-((e - bezel * 0.12) / (bezel * 0.16)) * ((e - bezel * 0.12) / (bezel * 0.16)));
  acc = over(acc, float3(1.0), rimGlow * (0.55 * band + 0.18 * exp(-e / (bezel * 0.6))) * (0.5 + 0.5 * front));
  float glintAt = min(max(2.5, bezel * 0.3), 7.0);
  float arc = max(near(ang, light), 0.8 * near(ang, light + 3.14159265));
  float stroke = exp(-((e - glintAt) / 1.5) * ((e - glintAt) / 1.5));
  acc = over(acc, float3(1.0), min(1.0, glints * 1.3 * arc * stroke));
  float crisp = exp(-e / 0.75);
  float soft = exp(-e / (bezel * 0.45));
  acc = over(acc, float3(1.0), spec * (crisp * (0.22 + 0.78 * pow(front, 1.5) + 0.5 * back * back) + soft * 0.2 * (front * front + 0.55 * back * back)));
  return half4(acc);
}
`)!;

export function rimUniforms(x: number, y: number, w: number, h: number, r: number, bezel: number, rim: Rim) {
  "worklet";
  return {
    rect: [x, y, w, h],
    radius: Math.min(r, w / 2, h / 2),
    bezel: Math.max(1, Math.min(bezel, w / 2, h / 2)),
    light: (rim.light * Math.PI) / 180,
    outline: rim.outline,
    iridescence: rim.iridescence,
    rimGlow: rim.rimGlow,
    glints: rim.glints,
    spec: rim.spec,
  };
}

export function lensUniforms(x: number, y: number, w: number, h: number, r: number, o: Optics, dpr: number) {
  "worklet";
  const fit = fitOptics(w, h, o);
  return {
    rect: [x * dpr, y * dpr, w * dpr, h * dpr],
    radius: Math.min(r, w / 2, h / 2) * dpr,
    bezel: fit.bezel * dpr,
    thickness: o.thickness * dpr,
    ior: o.ior,
    curve: o.curve,
    gain: fit.gain,
    zoom: fit.zoom,
    split: fit.split,
  };
}

export function RimLight({
  x,
  y,
  width,
  height,
  r,
  uniforms,
}: {
  x: Num;
  y: Num;
  width: Num;
  height: Num;
  r: Num;
  uniforms: ReturnType<typeof rimUniforms> | SharedValue<ReturnType<typeof rimUniforms>>;
}) {
  return (
    <RoundedRect x={x} y={y} width={width} height={height} r={r}>
      <Shader source={RIM_FX} uniforms={uniforms} />
    </RoundedRect>
  );
}

export function useRim(inverted = false): Rim {
  const { dark } = useTheme();
  return dark !== inverted ? BUBBLE_RIM_DARK : BUBBLE_RIM;
}

export const BlurTarget = createContext<RefObject<View | null> | null>(null);

type Num = number | SharedValue<number>;

const SURFACE_BEZEL = 16;

function useMilk(dense: boolean, solid: boolean) {
  const { dark } = useTheme();
  if (dark)
    return dense
      ? ["rgba(255,255,255,0.1)", "rgba(255,255,255,0.05)"]
      : ["rgba(255,255,255,0.08)", "rgba(255,255,255,0.02)"];
  if (solid) return ["rgba(255,255,255,0.86)", "rgba(255,255,255,0.68)", "rgba(248,248,250,0.55)"];
  if (dense) return ["rgba(255,255,255,0.78)", "rgba(255,255,255,0.55)", "rgba(244,244,248,0.4)"];
  return ["rgba(255,255,255,0.7)", "rgba(255,255,255,0.32)", "rgba(240,240,245,0.18)"];
}

const BubbleFilm = memo(function BubbleFilm({
  radius,
  milk,
  rim,
  inverted = false,
}: {
  radius: number;
  milk: string[] | null;
  rim: boolean;
  inverted?: boolean;
}) {
  const light = useRim(inverted);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const { w, h } = size;
  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
    >
      {w && h ? (
        <Canvas style={StyleSheet.absoluteFill}>
          {milk ? (
            <RoundedRect x={0} y={0} width={w} height={h} r={radius}>
              <SkiaRadial
                c={vec(w / 2, h * 0.48)}
                r={Math.hypot(w * 0.75, h * 0.7) * 0.75}
                colors={milk}
                positions={milk.length === 3 ? [0, 0.7, 1] : undefined}
              />
            </RoundedRect>
          ) : null}
          {rim ? (
            <RimLight
              x={0}
              y={0}
              width={w}
              height={h}
              r={radius}
              uniforms={rimUniforms(0, 0, w, h, radius, SURFACE_BEZEL, light)}
            />
          ) : null}
        </Canvas>
      ) : null}
    </View>
  );
});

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
  const milk = useMilk(dense, glass === "critly" && dense);
  const [box, setBox] = useState({ w: 0, h: 0 });
  if (glass !== "off") {
    const surface = dense ? REGULAR : CLEAR;
    const fit = fitOptics(Math.max(box.w, 1), Math.max(box.h, 1), surface.optics);
    return (
      <View
        pointerEvents="none"
        onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
        style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden" }]}
      >
        {target ? (
          <GlassBackdrop
            target={target}
            style={StyleSheet.absoluteFill}
            radius={radius}
            bezel={fit.bezel}
            thickness={surface.optics.thickness}
            ior={surface.optics.ior}
            curve={surface.optics.curve}
            gain={fit.gain}
            zoom={fit.zoom}
            split={fit.split}
            blur={surface.blur}
            saturate={surface.saturate}
            tint={dark ? argb(c.field, dense ? 0.7 : 0.4) : 0}
            edge="none"
            edgeSolid={0}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: c.field }]} />
        )}
        <BubbleFilm radius={radius} milk={milk} rim={rim} />
      </View>
    );
  }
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
  inverted = false,
}: {
  radius: number;
  press?: SharedValue<number>;
  keepSheen?: boolean;
  inverted?: boolean;
}) {
  const { dark } = useTheme();
  const glass = useGlass();
  const glow = useAnimatedStyle(() => ({ opacity: 0.6 + 0.4 * Math.max(0, press?.value ?? 0) }));
  const held = useAnimatedStyle(() => ({ opacity: Math.max(0, press?.value ?? 0) }));
  if (glass === "plain" || (glass === "critly" && !keepSheen))
    return (
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden" }]}>
        <Animated.View style={[StyleSheet.absoluteFill, held]}>
          <Svg width="100%" height="100%">
            <Defs>
              <RadialGradient id="held" cx="50%" cy="50%" rx="60%" ry="60%">
                <Stop offset="0" stopColor="#fff" stopOpacity={dark !== inverted ? 0.24 : 0.9} />
                <Stop offset="1" stopColor="#fff" stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Rect width="100%" height="100%" rx={radius} fill="url(#held)" />
          </Svg>
        </Animated.View>
        <BubbleFilm radius={radius} milk={null} rim inverted={inverted} />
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
const KNOB = knobOptics(28);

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
  const bubble = useGlass() !== "off";
  const light = useRim();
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
  const [gx, gy] = bubble ? [1.5, 1.6] : [1.5, 1.32];
  const track = useDerivedValue(() => interpolateColor(x.value, [0, 20], [off, lit]));
  const kw = useDerivedValue(() => 28 * (1 + (gx - 1) * press.value) * stretch.value);
  const kh = useDerivedValue(() => 28 * (1 + (gy - 1) * press.value) * (1 - (stretch.value - 1) * 0.5));
  const kx = useDerivedValue(() => PAD + 16 + x.value - kw.value / 2);
  const ky = useDerivedValue(() => PAD + 16 - kh.value / 2);
  const kr = useDerivedValue(() => kh.value / 2);
  const litWidth = useDerivedValue(() => {
    const rest = (x.value / 20) * 52;
    return rest + (16 + x.value - rest) * Math.min(Math.max(press.value, 0), 1);
  });
  const face = useDerivedValue(() => `rgba(255,255,255,${0.96 - 0.72 * press.value})`);
  const shineTop = useDerivedValue(() => vec(0, ky.value));
  const shineBottom = useDerivedValue(() => vec(0, ky.value + kh.value * 0.7));
  const clearCenter = useDerivedValue(() => vec(kx.value + kw.value / 2, ky.value + kh.value * 0.4));
  const clearRadius = useDerivedValue(() => Math.max(kw.value, kh.value) * 0.6);
  const lens = useDerivedValue(() => {
    const u = lensUniforms(kx.value, ky.value, kw.value, kh.value, kr.value, KNOB, dpr);
    const k = bubble ? 1 : press.value;
    return { ...u, gain: u.gain * k, zoom: u.zoom * k };
  });
  const rim = useDerivedValue(() => rimUniforms(kx.value, ky.value, kw.value, kh.value, kr.value, KNOB.bezel, light));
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
        press.value = withSpring(0, KNOB_PRESS);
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
                <RuntimeShader source={LENS_FX} uniforms={lens} />
              </Paint>
            }
          >
            {bubble ? (
              <Group clip={Skia.RRectXY(Skia.XYWHRect(PAD, PAD, 52, 32), 16, 16)}>
                <RoundedRect x={PAD} y={PAD} width={52} height={32} r={16} color={off} />
                <SkiaRect x={PAD} y={PAD} width={litWidth} height={32} color={lit} />
              </Group>
            ) : (
              <RoundedRect x={PAD} y={PAD} width={52} height={32} r={16} color={track} />
            )}
          </Group>
        </Group>
        {bubble ? (
          <>
            <RoundedRect x={kx} y={ky} width={kw} height={kh} r={kr}>
              <SkiaRadial
                c={clearCenter}
                r={clearRadius}
                colors={
                  dark
                    ? ["rgba(255,255,255,0.12)", "rgba(255,255,255,0.02)"]
                    : ["rgba(255,255,255,0.22)", "rgba(255,255,255,0.04)"]
                }
              />
            </RoundedRect>
            <RimLight x={kx} y={ky} width={kw} height={kh} r={kr} uniforms={rim} />
          </>
        ) : (
          <>
            <RoundedRect x={kx} y={ky} width={kw} height={kh} r={kr} color={face} />
            <RoundedRect x={kx} y={ky} width={kw} height={kh} r={kr}>
              <LinearGradient
                start={shineTop}
                end={shineBottom}
                colors={[dark ? "rgba(255,255,255,0.5)" : "rgba(255,255,255,0.9)", "rgba(255,255,255,0)"]}
              />
            </RoundedRect>
          </>
        )}
        <RoundedRect
          x={kx}
          y={ky}
          width={kw}
          height={kh}
          r={kr}
          style="stroke"
          strokeWidth={bubble ? 0.5 : 1}
          color={bubble ? (dark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.08)") : "rgba(0,0,0,0.12)"}
        />
      </Canvas>
    </Pressable>
  );
}

export function GlassFace({ radius, dense = false, ink = false }: { radius: number; dense?: boolean; ink?: boolean }) {
  const glass = useGlass();
  if (glass === "off") return null;
  if (ink) return <BubbleFilm radius={radius} milk={null} rim inverted />;
  return <LiquidFill radius={radius} dense={dense} />;
}
