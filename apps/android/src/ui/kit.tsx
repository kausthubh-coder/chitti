import type { ReactNode } from "react";
import { Pressable, type StyleProp, StyleSheet, Text, type TextStyle, View, type ViewStyle } from "react-native";
import { feel } from "../lib/haptics";
import { TYPE, useTheme } from "../lib/theme";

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
        shadowColor: "#000",
        shadowOpacity: 0.4,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 8 },
        elevation: 6,
      }
    : {
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: "rgba(0,0,0,0.06)",
        shadowColor: "#000",
        shadowOpacity: 0.1,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 6 },
        elevation: 4,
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
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: flat ? c.bubble : c.field,
        },
        flat ? null : float,
        pressed ? { transform: [{ scale: 0.94 }], backgroundColor: c.bubble } : null,
      ]}
    >
      {children}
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
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        onPress?.();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      style={({ pressed }) => [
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
          borderColor: c.line2,
          opacity: disabled ? 0.5 : 1,
        },
        pressed ? { transform: [{ scale: 0.96 }] } : null,
        style,
      ]}
    >
      {icon}
      <T v="label" color={primary ? c.onInk : c.ink} style={{ fontSize: 15 }}>
        {title}
      </T>
    </Pressable>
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
