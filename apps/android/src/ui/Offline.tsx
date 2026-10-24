import { router } from "expo-router";
import { Pressable } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChitti } from "../lib/store";
import { useTheme } from "../lib/theme";
import { T } from "./kit";

export function Offline() {
  const { status } = useChitti();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  if (status !== "offline") return null;
  return (
    <Pressable
      onPress={() => router.push("/settings")}
      style={{
        position: "absolute",
        top: insets.top + 8,
        alignSelf: "center",
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 16,
        backgroundColor: c.ink,
      }}
    >
      <T v="cap" color={c.onInk}>
        Can't reach the Mac. Retrying…
      </T>
    </Pressable>
  );
}
