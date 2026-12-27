import { lastAnswer, modelOptions } from "@chitti/core/modelSettings.logic";
import type { Bot, Command, ModelSettings } from "@chitti/core/protocol";
import { VOICE_CHOICES, voiceSettingsOf, voiceWord } from "@chitti/core/voice.logic";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { ActRow, Group, PickRow, Problem } from "../../ui/kit";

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
  const last = lastAnswer(state, bot.id);
  return (
    <>
      {last ? <p className="lead">{last}</p> : null}
      <ModelRows
        models={bot.models}
        everyBot={state.models}
        command={(models) => ({ type: "bot.update", botId: bot.id, patch: { models } })}
      />
    </>
  );
}

export function ModelRows({
  models,
  everyBot,
  command,
}: {
  models?: ModelSettings;
  everyBot?: ModelSettings;
  command: (models: ModelSettings) => Command;
}) {
  const { off, problem, save } = useSave();
  const { groups, custom } = modelOptions(models, everyBot);
  return (
    <>
      {groups.map(({ label, help, choices }) => (
        <Group key={help} label={label} help={help}>
          {choices.map((choice) => (
            <PickRow
              key={choice.key}
              title={choice.label}
              sub={choice.sub}
              name={choice.label}
              options={choice.options}
              picked={choice.value}
              disabled={off}
              onPick={(value) => save(command(choice.change(value)))}
            />
          ))}
        </Group>
      ))}
      <Problem>{problem}</Problem>
      {custom ? (
        <Group>
          <ActRow title="Back to automatic" disabled={off} onAct={() => save(command({}))} />
        </Group>
      ) : null}
    </>
  );
}
