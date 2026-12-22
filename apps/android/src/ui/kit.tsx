import { type ReactNode, useContext, useEffect } from "react";
import { Pressable, type StyleProp, StyleSheet, Text, type TextStyle, View, type ViewStyle } from "react-native";
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { feel } from "../lib/haptics";
import { CardInset, TYPE, useTheme } from "../lib/theme";

const SquishPressable = Animated.createAnimatedComponent(Pressable);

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

export function usePress(to = 0.97) {
  const still = useReducedMotion();
  const press = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: 1 - (1 - to) * press.value }] }));
  return {
    style: still ? null : style,
    onPressIn: () => {
      press.value = withTiming(1, { duration: 100 });
    },
    onPressOut: () => {
      press.value = withSpring(0, { stiffness: 420, damping: 30 });
    },
  };
}

export function useMessageBody(mine: boolean): ViewStyle {
  const { c } = useTheme();
  return { backgroundColor: mine ? c.me : c.bubble };
}

export function useCardFrame(): ViewStyle {
  const body = useMessageBody(false);
  const inset = useContext(CardInset);
  return inset ? {} : { padding: 14, borderRadius: 22, ...body };
}

export function useFloat(): ViewStyle {
  const { dark } = useTheme();
  return {
    boxShadow: dark
      ? "inset 0 0 0 1px rgba(255,255,255,0.07), 0 8px 24px rgba(0,0,0,0.4)"
      : "0 0 0 1px rgba(0,0,0,0.05), 0 6px 20px rgba(0,0,0,0.08)",
  };
}

export function IconButton({
  onPress,
  label,
  children,
  size = 48,
}: {
  onPress: () => void;
  label: string;
  children: ReactNode;
  size?: number;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => ({
        minWidth: size,
        height: size,
        borderRadius: size / 2,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? c.select : "transparent",
      })}
    >
      {children}
    </Pressable>
  );
}

export function Round({
  onPress,
  label,
  children,
  done = false,
  disabled = false,
  size = 44,
}: {
  onPress: () => void;
  label: string;
  children: ReactNode;
  done?: boolean;
  disabled?: boolean;
  size?: number;
}) {
  const { c } = useTheme();
  const float = useFloat();
  const squish = usePress(0.95);
  return (
    <SquishPressable
      onPress={() => {
        feel.toggle();
        onPress();
      }}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: done ? (disabled ? c.bubble : c.me) : c.field,
        },
        done ? null : float,
        squish.style,
      ]}
    >
      {children}
    </SquishPressable>
  );
}

type FabProps = { onPress?: () => void; label: string; children: ReactNode; size?: number; flat?: boolean };

export function Fab({ onPress, label, children, size = 44, flat = false }: FabProps) {
  const { c } = useTheme();
  const float = useFloat();
  const squish = usePress();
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
            backgroundColor: flat ? c.bubble : c.field,
          },
          flat ? null : float,
          squish.style,
        ]}
      >
        {children}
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
  tall = false,
  small = false,
  quiet = false,
  haptic = true,
}: {
  title: string;
  onPress?: () => void;
  primary?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  tall?: boolean;
  small?: boolean;
  quiet?: boolean;
  haptic?: boolean;
}) {
  const { c } = useTheme();
  const squish = usePress();
  const radius = tall ? 26 : small ? 17 : 22;
  return (
    <SquishPressable
      onPress={() => {
        if (haptic) feel.toggle();
        onPress?.();
      }}
      onPressIn={squish.onPressIn}
      onPressOut={squish.onPressOut}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      style={[
        {
          minHeight: tall ? 52 : small ? 34 : 44,
          paddingHorizontal: small ? (quiet ? 10 : 14) : 18,
          borderRadius: radius,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          backgroundColor: primary ? c.ink : quiet ? "transparent" : c.bubble2,
          borderWidth: primary || quiet ? 0 : 1,
          borderColor: c.line2,
          opacity: disabled ? 0.4 : 1,
        },
        style,
        squish.style,
      ]}
    >
      {icon}
      <T v="label" color={primary ? c.onInk : quiet ? c.ink2 : c.ink} style={{ fontSize: small ? 14 : 15 }}>
        {title}
      </T>
    </SquishPressable>
  );
}

export function Panel({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return <View style={[{ borderRadius: 16, backgroundColor: c.card, overflow: "hidden" }, style]}>{children}</View>;
}

export function Divider() {
  const { c } = useTheme();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.line2 }} />;
}

const SWITCH_W = 48;
const SWITCH_H = 29;
const KNOB = 25;
const TRAVEL = SWITCH_W - KNOB - 4;

export function SwitchMark({ on }: { on: boolean }) {
  const { c } = useTheme();
  const still = useReducedMotion();
  const at = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    at.value = still ? (on ? 1 : 0) : withSpring(on ? 1 : 0, { stiffness: 380, damping: 32 });
  }, [on, still, at]);
  const track = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(at.value, [0, 1], [c.line2, c.ok]) }));
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: TRAVEL * at.value }] }));
  return (
    <Animated.View style={[{ width: SWITCH_W, height: SWITCH_H, borderRadius: SWITCH_H / 2, padding: 2 }, track]}>
      <Animated.View
        style={[
          {
            width: KNOB,
            height: KNOB,
            borderRadius: KNOB / 2,
            backgroundColor: "#fff",
            boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
          },
          knob,
        ]}
      />
    </Animated.View>
  );
}

export function Switch({ on, label, onChange }: { on: boolean; label: string; onChange: (on: boolean) => void }) {
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        onChange(!on);
      }}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel={label}
      hitSlop={10}
    >
      <SwitchMark on={on} />
    </Pressable>
  );
}
