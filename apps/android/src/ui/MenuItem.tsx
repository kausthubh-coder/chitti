import type { LucideIcon } from "lucide-react-native";
import { Pressable } from "react-native";
import { useTheme } from "../lib/theme";
import { T } from "./kit";

export function MenuItem({
  label,
  icon: Icon,
  disabled = false,
  onPress,
}: {
  label: string;
  icon: LucideIcon;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { c } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 48,
        paddingHorizontal: 14,
        borderRadius: 14,
        opacity: disabled ? 0.4 : 1,
        backgroundColor: pressed ? c.select : "transparent",
      })}
    >
      <T v="label" style={{ flex: 1 }}>
        {label}
      </T>
      <Icon size={19} color={c.ink} strokeWidth={1.75} />
    </Pressable>
  );
}
