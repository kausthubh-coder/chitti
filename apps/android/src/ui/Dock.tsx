import { todayOf } from "@chitti/core/today.logic";
import { Canvas, RoundedRect } from "@shopify/react-native-skia";
import { router } from "expo-router";
import { Brain, type LucideIcon, MessageCircle, Plug, Search, Settings, Sun } from "lucide-react-native";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useDerivedValue, useReducedMotion, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { feel } from "../lib/haptics";
import { useChitti } from "../lib/store";
import { FONTS, useBubbles, useTheme } from "../lib/theme";
import { ThumbShadow } from "./BubbleControls";
import { Fab, useFloat } from "./kit";
import { GLIDE, KNOB_PRESS } from "./lens";
import { SoapFace, SoapPaint, soapAssets, useSoapMotion, useSoapUniforms } from "./soap/SoapFilm";
import { wobbleFor } from "./soap/soap.logic";

export const DOCK_HEIGHT = 60;
export const DOCK_SPACE = DOCK_HEIGHT + 28;

const TABS: Record<string, { label: string; Icon: LucideIcon }> = {
  index: { label: "Today", Icon: Sun },
  bots: { label: "Bots", Icon: MessageCircle },
  connections: { label: "Connections", Icon: Plug },
  memory: { label: "Memory", Icon: Brain },
  settings: { label: "Settings", Icon: Settings },
};
const INSET = 5;

type DockProps = {
  state: { index: number; routes: { key: string; name: string }[] };
  navigation: { navigate: (name: string) => void };
};

export function Dock({ state, navigation }: DockProps) {
  const { c, dark } = useTheme();
  const insets = useSafeAreaInsets();
  const bubbles = useBubbles() && !!soapAssets();
  const still = useReducedMotion();
  const float = useFloat();
  const { state: app } = useChitti();
  const waiting = useMemo(() => todayOf(app).count, [app]);
  const [width, setWidth] = useState(0);
  const count = state.routes.length;
  const slot = width ? (width - INSET * 2) / count : 0;
  const x = useSharedValue(0);
  const press = useSharedValue(0);
  const placed = useRef(false);
  const wobble = useSharedValue(wobbleFor("thumb", 25, 1));
  const motion = useSoapMotion(wobble);
  const box = useDerivedValue(() => {
    const swell = 1 + 0.06 * press.value;
    const w = slot * swell;
    const h = (DOCK_HEIGHT - INSET * 2) * (1 + 0.08 * press.value);
    return { x: INSET + x.value + (slot - w) / 2, y: (DOCK_HEIGHT - h) / 2, w, h };
  });
  const film = useSoapUniforms({
    look: "thumb",
    box,
    corner: 999,
    motion,
    tint: dark ? "rgba(255,255,255,0.04)" : "rgba(255,255,255,0.97)",
    seed: 31,
    held: press,
  });
  const plainX = useDerivedValue(() => box.value.x);
  const plainY = useDerivedValue(() => box.value.y);
  const plainW = useDerivedValue(() => box.value.w);
  const plainH = useDerivedValue(() => box.value.h);

  useEffect(() => {
    if (!slot) return;
    const to = state.index * slot;
    if (placed.current && !still) x.value = withSpring(to, GLIDE);
    else x.value = to;
    placed.current = true;
  }, [slot, state.index, still, x]);

  return (
    <>
      <Svg
        pointerEvents="none"
        style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: insets.bottom + DOCK_HEIGHT + 44 }}
      >
        <Defs>
          <LinearGradient id="dock-fade" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={c.bg} stopOpacity={0} />
            <Stop offset="0.35" stopColor={c.bg} stopOpacity={0.92} />
            <Stop offset="1" stopColor={c.bg} stopOpacity={1} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#dock-fade)" />
      </Svg>
      <View
        pointerEvents="box-none"
        style={{
          position: "absolute",
          left: 12,
          right: 12,
          bottom: insets.bottom + 12,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <View
          accessibilityRole="tablist"
          onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
          style={[
            { flex: 1, height: DOCK_HEIGHT, borderRadius: DOCK_HEIGHT / 2, flexDirection: "row", padding: INSET },
            float,
          ]}
        >
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { borderRadius: DOCK_HEIGHT / 2, backgroundColor: c.field }]}
          />
          {bubbles ? <SoapFace radius={DOCK_HEIGHT / 2} look="rim" /> : null}
          {width ? (
            <Canvas pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: DOCK_HEIGHT / 2 }]}>
              {bubbles ? (
                <>
                  <ThumbShadow box={box} />
                  <SoapPaint x={0} y={0} width={width} height={DOCK_HEIGHT} uniforms={film} />
                </>
              ) : (
                <RoundedRect x={plainX} y={plainY} width={plainW} height={plainH} r={999} color={c.select} />
              )}
            </Canvas>
          ) : null}
          {state.routes.map((route, i) => {
            const tab = TABS[route.name];
            if (!tab) return null;
            const on = state.index === i;
            return (
              <Pressable
                key={route.key}
                accessibilityRole="tab"
                accessibilityLabel={route.name === "index" && waiting ? `${tab.label}, ${waiting} waiting` : tab.label}
                accessibilityState={{ selected: on }}
                onPressIn={() => {
                  if (!still) press.value = withTiming(1, { duration: 120 });
                  motion.press(true);
                }}
                onPressOut={() => {
                  press.value = withSpring(0, KNOB_PRESS);
                  motion.press(false);
                }}
                onPress={() => {
                  if (on) return;
                  feel.toggle();
                  navigation.navigate(route.name);
                }}
                style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
              >
                <tab.Icon size={22} color={on ? c.ink : c.ink3} strokeWidth={on ? 2 : 1.75} />
                {route.name === "index" && waiting ? (
                  <View
                    style={{
                      position: "absolute",
                      top: 2,
                      left: "50%",
                      marginLeft: 4,
                      minWidth: 18,
                      height: 18,
                      paddingHorizontal: 5,
                      borderRadius: 9,
                      backgroundColor: c.need,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ color: "#fff", fontFamily: FONTS.bold, fontSize: 11, lineHeight: 14 }}>
                      {waiting}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        <Fab label="Search" size={DOCK_HEIGHT} onPress={() => router.push("/search")}>
          <Search size={22} color={c.ink} strokeWidth={1.75} />
        </Fab>
      </View>
    </>
  );
}
