import { botGrants } from "@chitti/core/botAccess.logic";
import { modelOptions } from "@chitti/core/modelSettings.logic";
import type { Bot } from "@chitti/core/protocol";
import { VOICE_CHOICES, voiceSettingsOf, voiceWord } from "@chitti/core/voice.logic";
import { CreditCard, FileCheck, Send, ShieldCheck, Trash } from "lucide-react-native";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { ActRow, Group, Note, PickRow, Problem, Row, Small } from "../../ui/rows";
import { useConnectionsView } from "../connections/connectionsApi";

const ALWAYS_ALLOW = "When you tap Always allow on something it asks, it shows up here.";

export const useGrants = (bot: Bot) => {
  const { state } = useChitti();
  return botGrants(state, bot, useConnectionsView());
};

export function DoesWithoutAsking({ bot }: { bot: Bot }) {
  const grants = useGrants(bot);
  const { off, problem, save } = useSave();
  return (
    <>
      <Group label="You said yes to these" help={grants.length ? ALWAYS_ALLOW : undefined}>
        {grants.length ? (
          grants.map(({ key, what, where, remove }) => (
            <Row
              key={key}
              icon={ShieldCheck}
              title={what}
              sub={where}
              end={
                <Small
                  title="Ask me"
                  label={`Ask me again: ${what}, ${where}`}
                  disabled={off}
                  onPress={() => save(remove)}
                />
              }
            />
          ))
        ) : (
          <Note>{`Nothing yet. ${ALWAYS_ALLOW}`}</Note>
        )}
      </Group>
      <Problem>{problem}</Problem>
      <Group
        label="It always asks before it"
        help="You can allow the last three for one site when it asks. Paying always asks."
      >
        <Row icon={CreditCard} title="Pays for anything" />
        <Row icon={FileCheck} title="Submits your work" />
        <Row icon={Send} title="Sends or posts" />
        <Row icon={Trash} title="Deletes something" />
      </Group>
    </>
  );
}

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
