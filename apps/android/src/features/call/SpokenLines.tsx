import type { CallSpeaker } from "@chitti/core/protocol";
import { View } from "react-native";
import { useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";

export function SpokenLines({ lines, name }: { lines: { role: CallSpeaker; text: string }[]; name: string }) {
  const { c } = useTheme();
  return (
    <View style={{ padding: 8, gap: 4, borderRadius: 14, backgroundColor: c.bubble2 }}>
      {lines.map((line, i) => {
        const mine = line.role === "you";
        return (
          <View
            key={i}
            accessible
            accessibilityLabel={`${mine ? "You" : name}: ${line.text}`}
            style={{
              alignSelf: mine ? "flex-end" : "flex-start",
              maxWidth: "85%",
              paddingHorizontal: 10,
              paddingVertical: 5,
              borderRadius: 12,
              backgroundColor: mine ? c.me : c.bubble,
            }}
          >
            <T color={mine ? c.onMe : c.ink} style={{ fontSize: 14, lineHeight: 19 }}>
              {line.text}
            </T>
          </View>
        );
      })}
    </View>
  );
}
