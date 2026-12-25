import { waitingBots } from "@chitti/core/chatRows.logic";
import { router } from "expo-router";
import { ChevronRight, Inbox } from "lucide-react-native";
import { memo } from "react";
import { Pressable } from "react-native";
import { feel } from "../../lib/haptics";
import { useFromChitti } from "../../lib/store";
import { FONTS, useTheme } from "../../lib/theme";
import { T } from "../../ui/kit";

export const NeedsYouRow = memo(function NeedsYouRow() {
  const { c } = useTheme();
  const count = useFromChitti(({ state }) => waitingBots(state).reduce((sum, { asks }) => sum + asks.length, 0));
  if (!count) return null;
  return (
    <Pressable
      onPress={() => {
        feel.toggle();
        router.push("/needs");
      }}
      accessibilityRole="button"
      accessibilityLabel={`Needs you, ${count}`}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        minHeight: 48,
        marginHorizontal: 8,
        paddingHorizontal: 12,
        borderRadius: 14,
        backgroundColor: pressed ? c.select : "transparent",
      })}
    >
      <Inbox size={22} color={c.ink} strokeWidth={1.75} />
      <T v="label" style={{ flex: 1 }}>
        Needs you
      </T>
      <T v="cap" color={c.ink3} style={{ fontFamily: FONTS.semibold, fontVariant: ["tabular-nums"] }}>
        {count}
      </T>
      <ChevronRight size={18} color={c.ink3} strokeWidth={1.75} />
    </Pressable>
  );
});
