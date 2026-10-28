import { offersGitHub, releasePage, updateView } from "@chitti/core/update.logic";
import { Download } from "lucide-react-native";
import { Linking, Pressable, View } from "react-native";
import { useTheme } from "../lib/theme";
import { updateAction, useUpdate } from "../lib/update";
import { Button, T } from "./kit";

export function UpdateBanner() {
  const { c } = useTheme();
  const update = useUpdate();
  if (!update.available) return null;
  const view = updateView(update.phase, update.available.bytes, update.received);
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
          {view.note}
        </T>
        {offersGitHub(update.phase) ? (
          <Pressable
            accessibilityRole="link"
            hitSlop={10}
            onPress={() => Linking.openURL(releasePage(update.available!.version))}
          >
            <T v="meta" color={c.ink} style={{ textDecorationLine: "underline" }}>
              Get it from GitHub instead
            </T>
          </Pressable>
        ) : null}
      </View>
      <Button
        title={view.label}
        onPress={() => updateAction(view.action)}
        disabled={view.action === null}
        style={{ minHeight: 40 }}
      />
    </View>
  );
}
