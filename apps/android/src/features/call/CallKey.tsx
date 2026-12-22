import { CALL_SOUND, voiceRows } from "@chitti/core/callRunning.logic";
import type { CallKeyView } from "@chitti/core/protocol";
import { router } from "expo-router";
import { Fragment, useState } from "react";
import { View } from "react-native";
import { postPrivate, useApi } from "../../lib/store";
import { useTheme } from "../../lib/theme";
import { Button, Divider, Panel, Section, SettingRow, T } from "../../ui/kit";

export function CallKey() {
  const view = useApi<CallKeyView>("/api/calls/key");
  const { c } = useTheme();
  const [error, setError] = useState<string | null>(null);
  if (!view) return null;
  const forget = async () =>
    setError(await postPrivate("/api/calls/key/forget", {}, "Couldn't remove the key. Try again."));
  return (
    <Section title="Calls">
      <Panel>
        {voiceRows(view).map(({ name, line, key }, i) => (
          <Fragment key={name}>
            {i ? <Divider /> : null}
            <SettingRow title={name} line={(key && error) || line} stack={key}>
              {key ? (
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button
                    title={view.saved ? "Replace key" : "Add key"}
                    onPress={() => router.push("/elevenlabs-key")}
                  />
                  {view.saved ? <Button title="Remove" onPress={forget} /> : null}
                </View>
              ) : null}
            </SettingRow>
          </Fragment>
        ))}
      </Panel>
      <T v="meta" color={c.ink3} style={{ paddingHorizontal: 4 }}>
        {CALL_SOUND}
      </T>
    </Section>
  );
}
