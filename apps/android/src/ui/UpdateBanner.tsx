import { Download } from "lucide-react-native";
import { View } from "react-native";
import { useTheme } from "../lib/theme";
import { installUpdate, useUpdate } from "../lib/update";
import { Button, T } from "./kit";

const NOTE: Record<string, string> = {
  downloading: "Downloading…",
  installing: "Confirm the update in the prompt.",
  "needs-permission": "Allow installs from Chitti, then tap Update again.",
  failed: "Couldn't update. Try again.",
};

export function UpdateBanner() {
  const { c } = useTheme();
  const update = useUpdate();
  if (!update.available) return null;
  const busy = update.phase === "downloading" || update.phase === "installing";
  return (
    <View
      style={{
        margin: 16,
        marginBottom: 4,
        padding: 14,
        borderRadius: 14,
        backgroundColor: c.bubble,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
      }}
    >
      <Download size={20} color={c.ink2} strokeWidth={1.75} />
      <View style={{ flex: 1, gap: 2 }}>
        <T v="label">Chitti {update.available.version} is ready</T>
        <T v="meta" color={c.ink3}>
          {NOTE[update.phase] ?? `${Math.round(update.available.bytes / 1_000_000)} MB from the Mac`}
        </T>
      </View>
      <Button title={busy ? "Updating" : "Update"} onPress={installUpdate} disabled={busy} style={{ minHeight: 40 }} />
    </View>
  );
}
