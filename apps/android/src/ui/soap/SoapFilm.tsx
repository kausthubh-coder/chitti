import {
  AlphaType,
  Canvas,
  ColorType,
  FilterMode,
  ImageShader,
  MipmapMode,
  Rect,
  Shader,
  Skia,
} from "@shopify/react-native-skia";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { PixelRatio, StyleSheet, View } from "react-native";
import {
  type SharedValue,
  useAnimatedReaction,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useTheme } from "../../lib/theme";
import {
  bevelFor,
  liveness,
  modeBasis,
  oilLarge,
  resizeKick,
  type SoapLook,
  soapMaterial,
  toward,
  wobbleFor,
} from "./soap.logic";
import { SOAP_SKSL } from "./soap.sksl";
import { FILM_COLUMNS, FILM_ROWS, FILM_TABLE, NOISE_ATLAS, NOISE_TABLE } from "./tables.gen";

function makeFilmAssets() {
  try {
    const source = process.env.EXPO_PUBLIC_BREAK_SOAP ? "half4 main(float2 p) { broken }" : SOAP_SKSL;
    const effect = Skia.RuntimeEffect.Make(source);
    const film = Skia.Image.MakeImage(
      { width: FILM_COLUMNS, height: FILM_ROWS, colorType: ColorType.RGBA_8888, alphaType: AlphaType.Opaque },
      Skia.Data.fromBase64(FILM_TABLE),
      FILM_COLUMNS * 4,
    );
    const noise = Skia.Image.MakeImage(
      { width: NOISE_ATLAS, height: NOISE_ATLAS, colorType: ColorType.Gray_8, alphaType: AlphaType.Opaque },
      Skia.Data.fromBase64(NOISE_TABLE),
      NOISE_ATLAS,
    );
    return effect && film && noise ? { effect, film, noise } : null;
  } catch {
    return null;
  }
}

let assets: ReturnType<typeof makeFilmAssets> | undefined;
export function soapAssets() {
  if (assets === undefined) assets = makeFilmAssets();
  return assets;
}

const OMEGA2 = 2 * Math.PI * 2.1;
const OMEGA3 = OMEGA2 * Math.sqrt(30 / 12);
const OMEGA_SQUASH = 2 * Math.PI * 3.2;
const REST = { mass: 1, energyThreshold: 0.002 };
const MODE2 = { ...REST, stiffness: OMEGA2 * OMEGA2, damping: 2 * 0.09 * OMEGA2 };
const MODE3 = { ...REST, stiffness: OMEGA3 * OMEGA3, damping: 2 * 0.09 * OMEGA3 };
const SQUASH = { ...REST, stiffness: OMEGA_SQUASH * OMEGA_SQUASH, damping: 2 * 0.22 * OMEGA_SQUASH };
const AT_REST = 0.00001;
const CLEAR = [1, 1, 1, 0];
const LINEAR = { filter: FilterMode.Linear, mipmap: MipmapMode.None };
const BLEED = 10;
const BUDGET = 40;
const WIDE_FROM = 160;

function colorArray(color: string) {
  const c = Skia.Color(color);
  return [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0, c[3] ?? 0];
}

function push(mode: SharedValue<number>, spring: typeof MODE2, velocity: number) {
  "worklet";
  if (Math.abs(mode.value) < AT_REST) mode.value = velocity < 0 ? -AT_REST : AT_REST;
  mode.value = withSpring(0, { ...spring, velocity });
}

export function useSoapMotion(wobble: SharedValue<number>) {
  const still = useReducedMotion();
  const a = useSharedValue(0);
  const b = useSharedValue(0);
  const c = useSharedValue(0);
  const d = useSharedValue(0);
  const squash = useSharedValue(0);
  const kick = (strength: number, angle: number) => {
    "worklet";
    if (still) return;
    const amount = strength * wobble.value;
    push(a, MODE2, Math.cos(angle * 2) * amount);
    push(b, MODE2, Math.sin(angle * 2) * amount);
    push(c, MODE3, Math.cos(angle * 3) * amount * 0.5);
    push(d, MODE3, Math.sin(angle * 3) * amount * 0.5);
  };
  const press = (down: boolean) => {
    "worklet";
    if (still) return;
    squash.value = withSpring(down ? 0.075 * wobble.value : 0, SQUASH);
    if (!down) kick(0.6, Math.PI / 2);
  };
  return { a, b, c, d, squash, kick, press };
}

export type SoapMotion = ReturnType<typeof useSoapMotion>;

export function useSoapUniforms({
  look,
  box,
  corner,
  motion,
  tilt,
  tint,
  seed,
  held,
}: {
  look: SoapLook;
  box: SharedValue<{ x: number; y: number; w: number; h: number }>;
  corner: number;
  motion: SoapMotion;
  tilt?: SharedValue<number>;
  tint: string;
  seed: number;
  held?: SharedValue<number>;
}) {
  const { dark } = useTheme();
  const dpr = PixelRatio.get();
  const material = useMemo(() => soapMaterial(look, dark), [look, dark]);
  const fixed = useMemo(() => {
    const m = material;
    const tintColor = colorArray(tint);
    return {
      uDpr: dpr,
      uOilEdge: m.oilEdge * dpr,
      uOilFade: m.oilFade,
      uClearCenter: m.clearCenter,
      uTint: tintColor,
      uSoap: m.tinted ? tintColor : CLEAR,
      uLightTheme: dark ? 0 : 1,
      uBottomShade: m.bottomShade,
      uGlass: m.glass,
      uSeed: (seed % 97) * 0.731,
    };
  }, [material, dark, tint, seed, dpr]);
  const { bevel, iridescence, liveIridescence, reflectivity, liveReflectivity, clearWidth, liveClearWidth } = material;
  return useDerivedValue(() => {
    const { x, y, w, h } = box.value;
    const half = Math.max(1, Math.min(w, h) / 2);
    const s = motion.squash.value;
    const grip = held ? Math.min(1, Math.max(0, held.value)) : 0;
    const alive = held
      ? grip
      : liveness(motion.a.value, motion.b.value, motion.c.value, motion.d.value, s, half, s > 0.01);
    const yaw = (tilt?.value ?? 0) * 0.35;
    const pitch = 0.03;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    return {
      ...fixed,
      uIridescence: toward(iridescence, liveIridescence, alive),
      uReflectivity: toward(reflectivity, liveReflectivity, alive),
      uClearWidth: toward(clearWidth, liveClearWidth, alive),
      uBody: held ? 1 - 0.9 * grip : 0,
      uCenter: [x + w / 2, y + h / 2],
      uRadius: half,
      uExtent: [w / 2 / half, h / 2 / half],
      uCorner: Math.min(1, corner / half),
      uBevel: bevelFor(half, bevel) / half,
      uModeBasis: modeBasis(motion.a.value, motion.b.value, motion.c.value, motion.d.value),
      uSquash: [1 + s * 0.7, 1 - s],
      uOilLarge: oilLarge(w, h),
      uEnvRotation: [cy, sy * sp, -sy * cp, 0, cp, sp, sy, -cy * sp, cy * cp],
    };
  });
}

export function SoapPaint({
  x,
  y,
  width,
  height,
  uniforms,
}: {
  x: number;
  y: number;
  width: number;
  height: number;
  uniforms: ReturnType<typeof useSoapUniforms>;
}) {
  const kit = soapAssets();
  if (!kit) return null;
  return (
    <Rect x={x} y={y} width={width} height={height}>
      <Shader source={kit.effect} uniforms={uniforms}>
        <ImageShader image={kit.noise} tx="repeat" ty="repeat" sampling={LINEAR} />
        <ImageShader image={kit.film} tx="clamp" ty="clamp" sampling={LINEAR} />
      </Shader>
    </Rect>
  );
}

let spent = 0;

function seedOf(look: string, width: number) {
  return (look.length * 31 + Math.round(width) * 7) % 9973;
}

export const SoapFace = memo(function SoapFace({
  radius,
  look: asked,
  press,
  tint,
  rebound = false,
}: {
  radius: number;
  look: SoapLook;
  press?: SharedValue<number>;
  tint?: string;
  rebound?: boolean;
}) {
  const { dark } = useTheme();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [allowed, setAllowed] = useState(false);
  const look = asked === "control" && size.w > WIDE_FROM ? "wide" : asked;
  const wobble = useSharedValue(wobbleFor(look, 22, 1));
  const motion = useSoapMotion(wobble);
  const box = useSharedValue({ x: BLEED, y: BLEED, w: 1, h: 1 });
  const shown = useRef({ w: 0, h: 0 });

  useEffect(() => {
    if (spent >= BUDGET) return;
    spent++;
    setAllowed(true);
    return () => {
      spent--;
    };
  }, []);

  useEffect(() => {
    if (!size.w || !size.h) return;
    const was = shown.current;
    shown.current = size;
    const half = Math.min(size.w, size.h) / 2;
    wobble.value = wobbleFor(look, half, 1);
    box.value = { x: BLEED, y: BLEED, w: size.w, h: size.h };
    const push = Math.max(resizeKick(was.w, size.w), resizeKick(was.h, size.h));
    if (push > 0) motion.kick(push, Math.random() * Math.PI * 2);
    else if (rebound && !was.w) motion.kick(1.4, Math.PI / 5);
  }, [size, look, wobble, box, motion, rebound]);

  useAnimatedReaction(
    () => (press ? press.value > 0.02 : false),
    (down, was) => {
      if (was === null || down === was) return;
      motion.press(down);
      if (down) motion.kick(1, Math.PI * 2 * ((Date.now() % 97) / 97));
    },
  );

  const tilt = useDerivedValue(() => (press ? Math.max(-1, Math.min(1, press.value)) * -0.35 : 0));
  const uniforms = useSoapUniforms({
    look,
    box,
    corner: radius,
    motion,
    tilt,
    tint:
      tint ?? (look === "solid" ? "rgba(255,255,255,0)" : dark ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.5)"),
    seed: seedOf(look, size.w),
  });

  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
    >
      {allowed && size.w && size.h ? (
        <Canvas
          pointerEvents="none"
          style={{
            position: "absolute",
            left: -BLEED,
            top: -BLEED,
            width: size.w + BLEED * 2,
            height: size.h + BLEED * 2,
          }}
        >
          <SoapPaint x={0} y={0} width={size.w + BLEED * 2} height={size.h + BLEED * 2} uniforms={uniforms} />
        </Canvas>
      ) : null}
    </View>
  );
});
