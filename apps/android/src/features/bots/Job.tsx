import { JOB_MAX } from "@chitti/core/protocol";
import { useState } from "react";
import { TextInput, View } from "react-native";
import { getClient } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, Section, T } from "../../ui/kit";

export function Job({ botId, saved }: { botId: string; saved: string }) {
  const { c } = useTheme();
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const job = draft ?? saved;
  return (
    <Section>
      <TextInput
        value={job}
        onChangeText={(v) => {
          setDraft(v);
          setMessage(null);
        }}
        multiline
        maxLength={JOB_MAX}
        accessibilityLabel="Job"
        placeholder="What this bot does, how it should work, and when to ask you."
        placeholderTextColor={c.ink3}
        style={[
          TYPE.body,
          {
            minHeight: 160,
            borderRadius: 16,
            backgroundColor: c.card,
            paddingHorizontal: 16,
            paddingVertical: 12,
            color: c.ink,
            textAlignVertical: "top",
          },
        ]}
      />
      {job !== saved ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button
            primary
            title="Save job"
            onPress={async () => {
              const result = await getClient().send({ type: "bot.update", botId, patch: { job } });
              if (result.ok) setDraft(null);
              setMessage(result.ok ? "Saved. It uses this from its next message." : result.error);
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
      {message || job === saved ? (
        <View style={{ paddingHorizontal: 4 }}>
          <T v="meta" color={c.ink2}>
            {message ?? "To change it by talking, tell the bot in chat."}
          </T>
        </View>
      ) : null}
    </Section>
  );
}
