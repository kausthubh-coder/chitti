import type { ReactNode, Ref } from "react";
import {
  Pressable,
  type StyleProp,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native";
import Animated from "react-native-reanimated";
import { feel } from "../lib/haptics";
import { TYPE, useGlass, useTheme } from "../lib/theme";
import { GlassFace, GlassSheen, LiquidFill, useGlassPress } from "./Glass";

const GlassPressable = Animated.createAnimatedComponent(Pressable);

type Variant = keyof typeof TYPE;

export function T({
  v = "body",
  color,
  style,
  children,
  lines,
}: {
  v?: Variant;
  color?: string;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  lines?: number;
}) {
  const { c } = useTheme();
  return (
    <Text style={[TYPE[v], { color: color ?? c.ink }, style]} numberOfLines={lines}>
      {children}
    </Text>
  );
}

export function useFloat(): ViewStyle {
  const { dark } = useTheme();
  return dark
    ? {
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: "rgba(255,255,255,0.09)",
        boxShadow: "0 6px 22px rgba(0,0,0,0.45)",
      }
    : {
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: "rgba(0,0,0,0.05)",
        boxShadow: "0 4px 20px rgba(0,0,0,0.07)",
      };
}

export function Fab({
  onPress,
  label,
  children,
  size = 44,
  flat = false,
}: {
  onPress?: () => void;
  label: string;
  children: ReactNode;
  size?: number;
  flat?: boolean;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const squish = useGlassPress();
  return (
    <Pressable
      onPress={
        onPress
          ? () => {
              feel.toggle();
              onPress();
            }
          : undefined
      }
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
    >
      <Animated.View
        style={[
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: flat ? c.bubble : undefined,
          },
          flat ? null : float,
          squish.style,
        ]}
      >
        {flat ? null : <LiquidFill radius={size / 2} rim={false} />}
        {children}
        <GlassSheen radius={size / 2} press={squish.press} />
      </Animated.View>
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  primary = false,
  disabled = false,
  icon,
  style,
  accessibilityLabel,
}: {
  title: string;
  onPress?: () => void;
  primary?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const { c } = useTheme();
  const glass = useGlass();
  const squish = useGlassPress([1.05, 1.1], [1.02, 0.96]);
  return (
    <GlassPressable
      onPress={() => {
        feel.toggle();
        onPress?.();
      }}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      style={[
        {
          minHeight: 44,
          paddingHorizontal: 18,
          borderRadius: 22,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          backgroundColor: primary ? c.ink : c.bubble2,
          borderWidth: primary ? 0 : 1,
          borderColor: glass === "off" ? c.line2 : "transparent",
          opacity: disabled ? 0.5 : 1,
        },
        style,
        squish.style,
      ]}
    >
      {primary ? null : <GlassFace radius={22} />}
      {icon}
      <T v="label" color={primary ? c.onInk : c.ink} style={{ fontSize: 15 }}>
        {title}
      </T>
      <GlassSheen radius={22} press={squish.press} inverted={primary} />
    </GlassPressable>
  );
}

export function Chip({ children, need = false }: { children: ReactNode; need?: boolean }) {
  const { c } = useTheme();
  return (
    <View
      style={{
        height: 26,
        paddingHorizontal: 10,
        borderRadius: 13,
        justifyContent: "center",
        backgroundColor: need ? `${c.need}1f` : c.bubble,
        maxWidth: 170,
      }}
    >
      {need ? null : <GlassFace radius={13} />}
      <T v="cap" color={need ? c.need : c.ink3} lines={1}>
        {children}
      </T>
    </View>
  );
}

export function Panel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return (
    <View style={[{ borderRadius: 14, borderWidth: 1, borderColor: c.line2, overflow: "hidden" }, style]}>
      {children}
    </View>
  );
}

export function Divider() {
  const { c } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.line2 }} />;
}

export function Section({ title, aside, children }: { title: string; aside?: string; children: ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        <T v="cap" color={c.ink3}>
          {title}
        </T>
        {aside ? (
          <T v="meta" color={c.ink3}>
            {aside}
          </T>
        ) : null}
      </View>
      {children}
    </View>
  );
}

const OUTER = ["flex", "flexGrow", "flexShrink", "flexBasis", "alignSelf", "width", "maxWidth", "minWidth"] as const;

export function GlassInput({ style, ref, ...props }: TextInputProps & { ref?: Ref<TextInput> }) {
  const glass = useGlass();
  if (glass === "off") return <TextInput ref={ref} style={style} {...props} />;
  const flat = StyleSheet.flatten(style) ?? {};
  const outer: ViewStyle = {};
  const inner: TextStyle = { ...flat, backgroundColor: "transparent" };
  for (const key of OUTER) {
    if (flat[key] !== undefined) {
      Object.assign(outer, { [key]: flat[key] });
      delete inner[key];
    }
  }
  for (const key of Object.keys(flat) as (keyof TextStyle)[]) {
    if (key.startsWith("margin")) {
      Object.assign(outer, { [key]: flat[key] });
      delete inner[key];
    }
  }
  const radius = typeof flat.borderRadius === "number" ? flat.borderRadius : 14;
  return (
    <View style={[outer, { borderRadius: radius }]}>
      <GlassFace radius={radius} />
      <TextInput ref={ref} style={inner} {...props} />
    </View>
  );
}
