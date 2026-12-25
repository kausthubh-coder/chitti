import { offlineLine } from "@chitti/core/client";
import { View } from "react-native";
import { useFromChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { T, usePill } from "./kit";

export function Offline() {
  const line = useFromChitti(({ status, offline }) => (status === "offline" ? offlineLine(offline) : null));
  const { c } = useTheme();
  const pill = usePill();
  return line ? (
    <View
      style={[
        {
          alignSelf: "center",
          marginTop: 6,
          marginHorizontal: 16,
          paddingVertical: 4,
          paddingHorizontal: 12,
          borderRadius: 14,
        },
        pill,
      ]}
    >
      <T v="meta" color={c.ink2} style={{ textAlign: "center" }}>
        {line}
      </T>
    </View>
  ) : null;
}
