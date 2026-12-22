import { Canvas, Group, Paint, RoundedRect, RuntimeShader, Text, useFont } from "@shopify/react-native-skia";
import { useEffect, useRef, useState } from "react";
import { type AccessibilityRole, PixelRatio, Pressable, View } from "react-native";
import {
  useAnimatedReaction,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { feel } from "../lib/haptics";
import { TYPE, useBubbles, useTheme } from "../lib/theme";
import { ThumbShadow } from "./BubbleControls";
import { segmentOptics } from "./bubble.logic";
import { T } from "./kit";
import { GLIDE, KNOB_PRESS, LENS_FX, lensUniforms, SETTLE } from "./lens";
import { SoapPaint, soapAssets, useSoapMotion, useSoapUniforms } from "./soap/SoapFilm";
import { wobbleFor } from "./soap/soap.logic";

const FIGTREE_MEDIUM = require("@expo-google-fonts/figtree/500Medium/Figtree_500Medium.ttf");

export type Segment<V extends string> = { value: V; label: string; color?: string; a11y?: string };

export function GlassSegments<V extends string>({
  segments,
  value,
  onPick,
  height = 34,
  role,
}: {
  segments: Segment<V>[];
  value: V;
  onPick: (v: V) => void;
  height?: number;
  role?: AccessibilityRole;
}) {
  const { c, dark } = useTheme();
  const bubble = useBubbles() && !!soapAssets();
  const radius = 999;
  const still = useReducedMotion();
  const dpr = PixelRatio.get();
  const font = useFont(FIGTREE_MEDIUM, TYPE.cap.fontSize * PixelRatio.getFontScale());
  const [boxes, setBoxes] = useState<Partial<Record<V, { x: number; y: number; w: number; h: number }>>>({});
  const [size, setSize] = useState({ w: 0, h: 0 });
  const shown = useRef<V | null>(null);
  const x = useSharedValue(0);
  const w = useSharedValue(0);
  const stretch = useSharedValue(1);
  const move = useSharedValue(0);
  const press = useSharedValue(0);
  const box = boxes[value];
  const top = box?.y ?? 0;
  const tall = box?.h ?? 0;

  useEffect(() => {
    if (!box) return;
    if (shown.current === null || shown.current === value || still) {
      x.value = box.x;
      w.value = box.w;
    } else {
      x.value = withSpring(box.x, GLIDE);
      w.value = withSpring(box.w, GLIDE);
      stretch.value = withSequence(withTiming(1.16, { duration: 160 }), withSpring(1, SETTLE));
      move.value = withSequence(withTiming(1, { duration: 120 }), withTiming(0, { duration: 380 }));
    }
    shown.current = value;
  }, [box, value, still, x, w, stretch, move]);

  const sx = useDerivedValue(() => stretch.value * (1 + 0.06 * press.value));
  const sy = useDerivedValue(() => (2 - stretch.value) * (1 + 0.16 * press.value));
  const rx = useDerivedValue(() => x.value - (w.value * sx.value - w.value) / 2);
  const ry = useDerivedValue(() => top - (tall * sy.value - tall) / 2);
  const rw = useDerivedValue(() => w.value * sx.value);
  const rh = useDerivedValue(() => tall * sy.value);
  const optics = segmentOptics(tall || height);
  const uniforms = useDerivedValue(() => {
    const u = lensUniforms(rx.value, ry.value, rw.value, rh.value, radius, optics, dpr);
    const k = still ? 0 : Math.min(Math.max(move.value, press.value), 1);
    return { ...u, gain: u.gain * k, zoom: u.zoom * k };
  });
  const wobble = useSharedValue(wobbleFor("thumb", 16, 1));
  const motion = useSoapMotion(wobble);
  const filmBox = useDerivedValue(() => ({ x: rx.value, y: ry.value, w: rw.value, h: rh.value }));
  useAnimatedReaction(
    () => press.value > 0.02,
    (down, was) => {
      if (was !== null && down !== was) motion.press(down);
    },
  );
  const film = useSoapUniforms({
    look: "thumb",
    box: filmBox,
    corner: 999,
    motion,
    tint: dark ? "rgba(255,255,255,0.04)" : "rgba(255,255,255,0.97)",
    seed: 23,
    held: press,
  });

  return (
    <View
      onLayout={(e) => setSize({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      style={{
        flexDirection: "row",
        gap: 2,
        padding: 2,
        borderRadius: 999,
        backgroundColor: c.sunken,
        borderWidth: 1,
        borderColor: c.line,
        alignSelf: "flex-start",
      }}
    >
      {font && box ? (
        <Canvas pointerEvents="none" style={{ position: "absolute", left: -1, top: -1, width: size.w, height: size.h }}>
          {bubble ? (
            <>
              <ThumbShadow box={filmBox} />
              <SoapPaint x={0} y={0} width={size.w} height={size.h} uniforms={film} />
            </>
          ) : (
            <RoundedRect x={rx} y={ry} width={rw} height={rh} r={radius} color={dark ? c.bubble2 : c.bg} />
          )}
          <Group transform={[{ scale: 1 / dpr }]}>
            <Group
              transform={[{ scale: dpr }]}
              layer={
                <Paint>
                  <RuntimeShader source={LENS_FX} uniforms={uniforms} />
                </Paint>
              }
            >
              {segments.map((s) => {
                const b = boxes[s.value];
                if (!b) return null;
                const metrics = font.getMetrics();
                return (
                  <Text
                    key={s.value}
                    font={font}
                    text={s.label}
                    x={b.x + (b.w - font.getTextWidth(s.label)) / 2}
                    y={b.y + b.h / 2 - (metrics.ascent + metrics.descent) / 2}
                    color={s.value === value ? (s.color ?? c.ink) : c.ink3}
                  />
                );
              })}
            </Group>
          </Group>
        </Canvas>
      ) : null}
      {segments.map((s) => (
        <Pressable
          key={s.value}
          onLayout={(e) => {
            const { x: left, y, width, height: h } = e.nativeEvent.layout;
            setBoxes((all) => ({ ...all, [s.value]: { x: left, y, w: width, h } }));
          }}
          onPress={() => {
            feel.toggle();
            onPick(s.value);
          }}
          onPressIn={() => {
            if (!still) press.value = withTiming(1, { duration: 130 });
          }}
          onPressOut={() => {
            press.value = withSpring(0, KNOB_PRESS);
          }}
          accessibilityRole={role}
          accessibilityLabel={s.a11y ?? s.label}
          accessibilityState={role === "radio" ? { checked: s.value === value } : { selected: s.value === value }}
          style={{ height, paddingHorizontal: 14, borderRadius: radius, justifyContent: "center" }}
        >
          <T
            v="cap"
            color={s.value === value ? (s.color ?? c.ink) : c.ink3}
            style={font && box ? { opacity: 0 } : undefined}
          >
            {s.label}
          </T>
        </Pressable>
      ))}
    </View>
  );
}
