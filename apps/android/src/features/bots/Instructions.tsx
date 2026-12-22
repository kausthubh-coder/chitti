import { INSTRUCTIONS_MAX } from "@chitti/core/protocol";
import { useState } from "react";
import { TextInput, View } from "react-native";
import { getClient } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, Section, T } from "../../ui/kit";

export function Instructions({ botId, saved }: { botId: string; saved: string }) {
  const { c } = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const instructions = draft ?? saved;
  return (
    <Section>
      <TextInput
        value={instructions}
        onChangeText={(v) => {
          setDraft(v);
          setMessage(null);
        }}
        multiline
        maxLength={INSTRUCTIONS_MAX}
        accessibilityLabel="Instructions"
        placeholder="How this bot should work, what to check, and when to ask you."
        placeholderTextColor={c.ink3}
        style={[
          TYPE.body,
          {
            minHeight: 120,
            borderRadius: 16,
            backgroundColor: c.card,
            paddingHorizontal: 16,
            paddingVertical: 12,
            color: c.ink,
            textAlignVertical: "top",
          },
        ]}
      />
      {instructions !== saved ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button
            primary
            title="Save instructions"
            onPress={async () => {
              const result = await getClient().send({ type: "bot.update", botId, patch: { instructions } });
              if (result.ok) setDraft(null);
              setMessage(result.ok ? "Saved. It uses them from its next message." : result.error);
            }}
          />
          <Button
            title="Cancel"
            onPress={() => {
              setDraft(null);
              setMessage(null);
            }}
          />
        </View>
      ) : null}
      {message ? (
        <View style={{ paddingHorizontal: 4 }}>
          <T v="meta" color={c.ink2}>
            {message}
          </T>
        </View>
      ) : null}
    </Section>
  );
}
