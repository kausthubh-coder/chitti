import type { ReactNode } from "react";
import { View } from "react-native";
import { useTheme } from "../lib/theme";
import { GlassSegments } from "./GlassSegments";
import { T } from "./kit";

export function RulePicker<V extends string>({
  label,
  icon,
  where,
  current,
  pick,
  choices,
}: {
  label: string;
  icon?: ReactNode;
  where: string;
  current: V;
  pick: (value: V) => void;
  choices: readonly { value: V; label: string }[];
}) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 8, paddingVertical: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {icon}
        <T style={{ fontSize: 15 }}>{label}</T>
      </View>
      <GlassSegments
        value={current}
        onPick={pick}
        segments={choices.map(({ value, label: text }) => ({
          value,
          label: text,
          color: value === "ask" || value === "asks" ? c.need : undefined,
          a11y: `${text}: ${label} on ${where}`,
        }))}
      />
    </View>
  );
}
