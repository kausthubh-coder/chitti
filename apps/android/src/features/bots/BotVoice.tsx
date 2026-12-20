import { botName } from "@chitti/core/bots.logic";
import type { Bot, VoiceSettings } from "@chitti/core/protocol";
import { checkVoiceDraft, PERSONA_MAX, VOICE_CHOICES, voiceSettingsOf } from "@chitti/core/voice.logic";
import { useState } from "react";
import { Pressable, TextInput, View } from "react-native";
import { feel } from "../../lib/haptics";
import { getClient, useChitti } from "../../lib/store";
import { TYPE, useTheme } from "../../lib/theme";
import { Button, Section, T } from "../../ui/kit";
import { ProfileCard } from "./ScreenAccess";

export function BotVoice({ bot }: { bot: Bot }) {
  const { c } = useTheme();
  const { status } = useChitti();
  const saved = voiceSettingsOf(bot);
  const [draft, setDraft] = useState<VoiceSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const online = status === "online";
  const shown = draft ?? saved;
  const check = checkVoiceDraft(saved, shown);
  const name = botName(bot);
  const edit = (next: VoiceSettings) => {
    setDraft(next);
    setNote(null);
  };
  const save = async () => {
    if (!check.changed || check.error !== null || busy || !online) return;
    setBusy(true);
    try {
      const receipt = await getClient().send({
        type: "bot.update",
        botId: bot.id,
        patch: { voiceSettings: check.settings },
      });
      if (receipt.ok) {
        feel.commit();
        setDraft(null);
        setNote({ ok: true, text: "Saved. The next call and assistant session use it." });
      } else setNote({ ok: false, text: receipt.error });
    } catch {
      setNote({ ok: false, text: "Couldn't confirm the save. Check the voice again in a moment." });
    } finally {
      setBusy(false);
    }
  };
  const message =
    check.changed && check.error
      ? { ok: false, text: check.error }
      : check.changed && !online
        ? { ok: true, text: "Reconnect to save." }
        : note;
  return (
    <Section title="Voice">
      <ProfileCard>
        <View style={{ padding: 14, gap: 16 }}>
          <View style={{ gap: 10 }} accessibilityRole="radiogroup" accessibilityLabel={`How ${name} sounds`}>
            <T v="label" style={{ fontSize: 15 }}>
              How {name} sounds
            </T>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {VOICE_CHOICES.map((choice) => {
                const on = shown.voice === choice.value;
                return (
                  <Pressable
                    key={choice.value}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on, disabled: busy }}
                    disabled={busy}
                    onPress={() => {
                      if (on) return;
                      feel.toggle();
                      edit({ ...shown, voice: choice.value });
                    }}
                    style={({ pressed }) => ({
                      minHeight: 44,
                      paddingHorizontal: 16,
                      borderRadius: 22,
                      justifyContent: "center",
                      backgroundColor: on ? c.ink : c.field,
                      borderWidth: on ? 0 : 1,
                      borderColor: c.line,
                      opacity: pressed && !on ? 0.7 : 1,
                    })}
                  >
                    <T v="label" color={on ? c.onInk : c.ink2} style={{ fontSize: 15 }}>
                      {choice.label}
                    </T>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View style={{ gap: 8 }}>
            <T v="label" style={{ fontSize: 15 }}>
              Persona
            </T>
            <TextInput
              value={shown.persona}
              onChangeText={(persona) => edit({ ...shown, persona })}
              editable={!busy}
              multiline
              maxLength={PERSONA_MAX}
              accessibilityLabel="Persona"
              accessibilityHint={`Tone and pace on calls and in the assistant. It changes how ${name} speaks, not what it can do.`}
              placeholder="Warm and brief. Give the answer first, then one detail."
              placeholderTextColor={c.ink3}
              style={[
                TYPE.body,
                {
                  minHeight: 104,
                  borderRadius: 14,
                  backgroundColor: c.field,
                  borderWidth: 1,
                  borderColor: c.line,
                  padding: 14,
                  lineHeight: 25,
                  color: c.ink,
                  textAlignVertical: "top",
                },
              ]}
            />
            <View style={{ flexDirection: "row", gap: 12 }}>
              <T v="meta" color={c.ink3} style={{ flex: 1 }}>
                Tone and pace on calls and in the assistant. It changes how {name} speaks, not what it can do.
              </T>
              <T v="meta" color={c.ink3} style={{ fontVariant: ["tabular-nums"] }}>
                {shown.persona.length}/{PERSONA_MAX}
              </T>
            </View>
          </View>
        </View>
      </ProfileCard>
      {check.changed ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Button
            primary
            title={busy ? "Saving…" : "Save voice"}
            disabled={busy || !online || check.error !== null}
            onPress={save}
          />
          <Button
            title="Cancel"
            disabled={busy}
            onPress={() => {
              setDraft(null);
              setNote(null);
            }}
          />
        </View>
      ) : null}
      {message ? (
        <View accessibilityLiveRegion="polite">
          <T v="meta" color={message.ok ? c.ink2 : c.need}>
            {message.text}
          </T>
        </View>
      ) : null}
    </Section>
  );
}
