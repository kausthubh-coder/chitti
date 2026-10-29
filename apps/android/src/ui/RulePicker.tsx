import type { RuleAction } from "@chitti/core/protocol";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { feel } from "../lib/haptics";
import { useTheme } from "../lib/theme";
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
}: {
  label: string;
  icon?: ReactNode;
  where: string;
  current: RuleAction;
  pick: (a: RuleAction) => void;
}) {
  const { c } = useTheme();
  return (
    <View style={{ gap: 8, paddingVertical: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {icon}
        <T style={{ fontSize: 15 }}>{label}</T>
      </View>
      <View
        style={{
          flexDirection: "row",
          gap: 2,
          padding: 2,
          borderRadius: 10,
          backgroundColor: c.sunken,
          borderWidth: 1,
          borderColor: c.line,
          alignSelf: "flex-start",
        }}
      >
        {ACTIONS.map(([a, text]) => (
          <Pressable
            key={a}
            onPress={() => {
              feel.toggle();
              pick(a);
            }}
            accessibilityLabel={`${text}: ${label} on ${where}`}
            accessibilityState={{ selected: current === a }}
            style={{
              height: 34,
              paddingHorizontal: 14,
              borderRadius: 8,
              justifyContent: "center",
              backgroundColor: current === a ? c.bg : "transparent",
              borderWidth: current === a ? 1 : 0,
              borderColor: c.line2,
            }}
          >
            <T v="cap" color={current === a ? (a === "ask" ? c.need : c.ink) : c.ink3}>
              {text}
            </T>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
