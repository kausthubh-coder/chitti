import { router } from "expo-router";
import { Check, Download, Share2, X } from "lucide-react-native";
import { View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { useTheme } from "../../lib/theme";
import { Round, T } from "../../ui/kit";
import type { useFileActions } from "./files";

type Actions = ReturnType<typeof useFileActions>;

export function CloseButton() {
  const { c } = useTheme();
  return (
    <Round label="Close" onPress={() => router.back()}>
      <X size={21} color={c.ink} strokeWidth={2} />
    </Round>
  );
}

export function FileButtons({ actions, save }: { actions: Actions; save: "Save" | "Download" }) {
  const { c } = useTheme();
  const color = actions.busy ? c.ink3 : c.ink;
  return (
    <View style={{ flexDirection: "row", gap: 8 }}>
      <Round label={save} onPress={actions.save} disabled={actions.busy}>
        <Download size={20} color={color} strokeWidth={1.9} />
      </Round>
      <Round label="Share" onPress={actions.share} disabled={actions.busy}>
        <Share2 size={19} color={color} strokeWidth={1.9} />
      </Round>
    </View>
  );
}

export function FileNote({ note, top }: { note: Actions["note"]; top: number }) {
  const { c } = useTheme();
  const Icon = note?.ok ? Check : X;
  return note ? (
    <Animated.View
      entering={FadeIn.duration(140)}
      exiting={FadeOut.duration(180)}
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      style={{
        position: "absolute",
        top,
        alignSelf: "center",
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 36,
        paddingLeft: 12,
        paddingRight: 16,
        borderRadius: 18,
        backgroundColor: c.me,
      }}
    >
      <Icon size={16} color={c.onMe} strokeWidth={2.5} />
      <T v="cap" color={c.onMe}>
        {note.text}
      </T>
    </Animated.View>
  ) : null;
}
