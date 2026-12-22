import { View } from "react-native";
import { useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { T, usePill } from "./kit";

export function Offline() {
  const { status } = useChitti();
  const { c } = useTheme();
  const pill = usePill();
  return status === "offline" ? (
    <View
      style={[{ alignSelf: "center", marginTop: 6, paddingVertical: 4, paddingHorizontal: 12, borderRadius: 14 }, pill]}
    >
      <T v="meta" color={c.ink2}>
        Can't reach the Mac. Retrying…
      </T>
    </View>
  ) : null;
}
