import { createContext, type RefObject, useContext, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { GlassBackdrop } from "../../modules/chitti-glass";
import { useBubbles, useTheme } from "../lib/theme";
import { BubbleSwitch } from "./BubbleControls";
import { argb, CLEAR, fitOptics, OVERLAY, REGULAR } from "./bubble.logic";
import { SETTLE } from "./lens";
import { SoapFace, soapAssets } from "./soap/SoapFilm";

export const BlurTarget = createContext<RefObject<View | null> | null>(null);

export function LiquidFill({
  radius,
  dense = false,
  rim = true,
  press,
}: {
  radius: number;
  dense?: boolean;
  rim?: boolean;
  press?: SharedValue<number>;
}) {
  const target = useContext(BlurTarget);
  const { c } = useTheme();
  const bubbles = useBubbles() && !!soapAssets();
  const [box, setBox] = useState({ w: 0, h: 0 });
  if (!bubbles)
    return (
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: radius,
            backgroundColor: c.field,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: c.line2,
          },
        ]}
      />
    );
  const surface = dense ? REGULAR : CLEAR;
  const fit = fitOptics(Math.max(box.w, 1), Math.max(box.h, 1), surface.optics);
  return (
    <View
      pointerEvents="none"
      onLayout={(e) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
      style={StyleSheet.absoluteFill}
    >
      <View style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: "hidden" }]}>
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
            tint={argb(c.bg, OVERLAY.tint)}
            edge="none"
            edgeSolid={0}
          />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: c.field }]} />
        )}
      </View>
      {rim ? <SoapFace radius={radius} look="control" press={press} /> : null}
    </View>
  );
}

const BUBBLE_GROW: [number, number] = [1.1, 1.1];
const BUBBLE_BOUNCE = { stiffness: 560, damping: 23.7, mass: 1 };

export function useGlassPress(grow: [number, number] = [1.06, 1.06]) {
  const still = useReducedMotion();
  const bubbles = useBubbles();
  const press = useSharedValue(0);
  const [sx, sy] = bubbles ? BUBBLE_GROW : grow;
  const style = useAnimatedStyle(() => ({
    transform: [{ scaleX: 1 + (sx - 1) * press.value }, { scaleY: 1 + (sy - 1) * press.value }],
  }));
  return {
    press,
    style: still ? null : style,
    onPressIn: () => {
      press.value = bubbles ? withSpring(1, BUBBLE_BOUNCE) : withTiming(1, { duration: 100 });
    },
    onPressOut: () => {
      press.value = withSpring(0, bubbles ? BUBBLE_BOUNCE : SETTLE);
    },
  };
}

export function GlassSheen({
  radius,
  press,
  solid = false,
}: {
  radius: number;
  press?: SharedValue<number>;
  solid?: boolean;
}) {
  const bubbles = useBubbles() && !!soapAssets();
  const { dark } = useTheme();
  const held = useAnimatedStyle(() => ({ opacity: Math.max(0, press?.value ?? 0) }));
  if (bubbles) return <SoapFace radius={radius} look={solid ? "solid" : "control"} press={press} />;
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        { borderRadius: radius, backgroundColor: dark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.05)" },
        held,
      ]}
    />
  );
}

export const GlassSwitch = BubbleSwitch;

export function GlassFace({ radius, live = false }: { radius: number; live?: boolean }) {
  const bubbles = useBubbles() && !!soapAssets();
  if (!bubbles) return null;
  return (
    <>
      {live ? <LiquidFill radius={radius} dense rim={false} /> : null}
      <SoapFace radius={radius} look="rim" rebound />
    </>
  );
}
