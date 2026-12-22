import { TOKENS } from "@chitti/core/tokens.gen";
import { ChevronRight } from "lucide-react-native";
import { type ReactNode, useContext } from "react";
import { Pressable, type StyleProp, StyleSheet, Text, type TextStyle, View, type ViewStyle } from "react-native";
import Animated from "react-native-reanimated";
import { feel } from "../lib/haptics";
import { CardInset, TYPE, useBubbles, useTheme } from "../lib/theme";
import { GlassSheen, LiquidFill, useGlassPress } from "./Glass";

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

export function useMessageBody(mine: boolean): ViewStyle {
  const { c, dark } = useTheme();
  const bubble = useBubbles();
  if (!bubble) return { backgroundColor: mine ? c.me : c.bubble };
  const drop = dark ? "0 6px 18px -8px rgba(0,0,0,0.7)" : "0 6px 18px -8px rgba(0,0,0,0.18)";
  if (mine)
    return {
      backgroundColor: c.me,
      boxShadow: `inset 0 0 0 0.5px rgba(255,255,255,${dark ? 0.12 : 0.06}), inset 0 1.5px 1px -0.5px rgba(255,255,255,${dark ? 0.2 : 0.22}), ${drop}`,
    };
  return {
    backgroundColor: (dark ? TOKENS.dark : TOKENS.light).bubble2,
    boxShadow: dark
      ? `inset 0 0 0 0.5px rgba(255,255,255,0.1), inset 0 1.5px 1px -0.5px rgba(255,255,255,0.14), ${drop}`
      : `inset 0 0 0 0.5px rgba(0,0,0,0.07), inset 0 1.5px 1px -0.5px rgba(255,255,255,0.95), ${drop}`,
  };
}

export function useCardFrame(): ViewStyle {
  const body = useMessageBody(false);
  const inset = useContext(CardInset);
  return inset ? {} : { padding: 14, borderRadius: 22, ...body };
}

export function useFloat(): ViewStyle {
  const { dark } = useTheme();
  const bubble = useBubbles();
  if (bubble) return { boxShadow: dark ? "0 8px 24px rgba(0,0,0,0.55)" : "0 8px 24px rgba(0,0,0,0.12)" };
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

type FabProps = { onPress?: () => void; label: string; children: ReactNode; size?: number; flat?: boolean };

export function Fab({ onPress, label, children, size = 44, flat = false }: FabProps) {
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
  const squish = useGlassPress([1.03, 1.05]);
  const bubble = useBubbles();
  const radius = tall ? 26 : small ? 17 : 22;
  return (
    <GlassPressable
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
          borderWidth: primary || quiet || bubble ? 0 : 1,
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
      {quiet ? null : <GlassSheen radius={radius} press={squish.press} solid={primary} />}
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
      <T v="cap" color={need ? c.need : c.ink3} lines={1}>
        {children}
      </T>
    </View>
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

export function Section({
  title,
  aside,
  action,
  children,
}: {
  title?: string;
  aside?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 8 }}>
      {title || aside || action ? (
        <View
          style={{
            flexDirection: "row",
            justifyContent: title ? "space-between" : "flex-end",
            alignItems: "center",
            paddingHorizontal: 4,
            minHeight: action ? 40 : undefined,
          }}
        >
          {title ? (
            <T v="cap" color={c.ink2}>
              {title}
            </T>
          ) : null}
          {aside ? (
            <T v="meta" color={c.ink3}>
              {aside}
            </T>
          ) : null}
          {action}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function SettingRow({
  icon,
  title,
  line,
  children,
  stack = false,
}: {
  icon?: ReactNode;
  title: string;
  line?: string;
  children?: ReactNode;
  stack?: boolean;
}) {
  const { c } = useTheme();
  return (
    <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 10, minHeight: 56, justifyContent: "center" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        {icon}
        <View style={{ flex: 1 }}>
          <T v="label">{title}</T>
          {line ? (
            <T v="meta" color={c.ink3}>
              {line}
            </T>
          ) : null}
        </View>
        {stack ? null : children}
      </View>
      {stack ? <View style={{ marginLeft: icon ? 30 : 0, alignSelf: "flex-start" }}>{children}</View> : null}
    </View>
  );
}

export function NavRow({
  icon,
  title,
  line,
  value,
  expanded,
  onPress,
  accessibilityLabel,
}: {
  icon?: ReactNode;
  title: string;
  line?: string;
  value?: string;
  expanded?: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityValue={value ? { text: value } : undefined}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      android_ripple={{ color: c.line2 }}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 56,
        paddingHorizontal: 16,
        paddingVertical: 12,
        backgroundColor: pressed || expanded ? c.hover : "transparent",
      })}
    >
      {icon}
      <View style={{ flex: 1 }}>
        <T v="label">{title}</T>
        {line ? (
          <T v="meta" color={c.ink3}>
            {line}
          </T>
        ) : null}
      </View>
      {value ? (
        <T v="meta" color={c.ink2} lines={1} style={{ maxWidth: "45%" }}>
          {value}
        </T>
      ) : null}
      <ChevronRight
        size={17}
        color={c.ink3}
        strokeWidth={1.75}
        style={expanded ? { transform: [{ rotate: "90deg" }] } : undefined}
      />
    </Pressable>
  );
}
