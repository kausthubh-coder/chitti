import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Button, Panel, SettingRow, T } from "../../ui/kit";

export function DeleteBot({ botId, name }: { botId: string; name: string }) {
  const { c } = useTheme();
  const [confirming, setConfirming] = useState(false);
  return (
    <Panel>
      {confirming ? (
        <SettingRow title={`Delete ${name}?`} line="Its chat, folder and memory go too. This can't be undone" stack>
          <View style={{ flexDirection: "row", gap: 6 }}>
            <Button small quiet title="Keep it" onPress={() => setConfirming(false)} />
            <Button
              small
              primary
              title="Delete"
              accessibilityLabel={`Delete ${name} and its chat`}
              onPress={async () => {
                feel.warn();
                const r = await getClient().send({ type: "bot.delete", botId });
                if (r.ok) router.dismissTo("/");
              }}
            />
          </View>
        </SettingRow>
      ) : (
        <Pressable
          onPress={() => setConfirming(true)}
          accessibilityRole="button"
          android_ripple={{ color: c.line2 }}
          style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 16 }}
        >
          <T v="label" color={c.bad}>
            Delete bot
          </T>
        </Pressable>
      )}
    </Panel>
  );
}
