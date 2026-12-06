import type { RuleAction } from "@chitti/core/protocol";
import type { ReactNode } from "react";
import { View } from "react-native";
import { useTheme } from "../lib/theme";
import { GlassSegments } from "./GlassSegments";
import { T } from "./kit";

const ACTIONS: [RuleAction, string][] = [
  ["allow", "Allow"],
  ["ask", "Ask"],
  ["never", "Never"],
];

export function RulePicker({
  label,
  icon,
  where,
  current,
  pick,
  askOnly = false,
}: {
  label: string;
  icon?: ReactNode;
  where: string;
  current: RuleAction;
  pick: (a: RuleAction) => void;
  askOnly?: boolean;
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
        segments={ACTIONS.filter(([a]) => !askOnly || a === "ask").map(([a, text]) => ({
          value: a,
          label: text,
          color: a === "ask" ? c.need : undefined,
          a11y: `${text}: ${label} on ${where}`,
        }))}
      />
    </View>
  );
}
