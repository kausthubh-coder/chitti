import { modelOptions } from "@chitti/core/modelSettings.logic";
import type { Bot, VoiceSettings } from "@chitti/core/protocol";
import { VOICE_CHOICES, voiceSettingsOf } from "@chitti/core/voice.logic";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { ActRow, Group, PickRow, Problem } from "../../ui/kit";

export const voiceWord = (voice: VoiceSettings["voice"]) =>
  voice === "auto" ? "Pick for me" : VOICE_CHOICES.find((choice) => choice.value === voice)!.label;

export function VoiceChoice({ bot }: { bot: Bot }) {
  const { off, problem, save } = useSave();
  const settings = voiceSettingsOf(bot);
  return (
    <>
      <Group help="You hear it on your next call. Speed and language are in the call.">
        {VOICE_CHOICES.map(({ value }) => (
          <ActRow
            key={value}
            title={voiceWord(value)}
            pressed={value === settings.voice}
            disabled={off}
            onAct={() =>
              save({ type: "bot.update", botId: bot.id, patch: { voiceSettings: { ...settings, voice: value } } })
            }
          />
        ))}
      </Group>
      <Problem>{problem}</Problem>
    </>
  );
}

export function ModelChoice({ bot }: { bot: Bot }) {
  const { state } = useChitti();
  const { off, problem, save } = useSave();
  const { choices, custom } = modelOptions(state, bot);
  return (
    <>
      <Group help="Automatic picks by what's available and how much of your plans is left. A change starts with its next message.">
        {choices.map((choice) => (
          <PickRow
            key={choice.key}
            title={choice.label}
            name={choice.label}
            options={choice.options}
            picked={choice.value}
            disabled={off}
            onPick={(value) => save({ type: "bot.update", botId: bot.id, patch: { models: choice.change(value) } })}
          />
        ))}
      </Group>
      <Problem>{problem}</Problem>
      {custom ? (
        <Group>
          <ActRow
            title="Back to automatic"
            disabled={off}
            onAct={() => save({ type: "bot.update", botId: bot.id, patch: { models: {} } })}
          />
        </Group>
      ) : null}
    </>
  );
}
