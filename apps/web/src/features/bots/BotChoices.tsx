import { botGrants } from "@chitti/core/botAccess.logic";
import { modelOptions } from "@chitti/core/modelSettings.logic";
import type { Bot, VoiceSettings } from "@chitti/core/protocol";
import { VOICE_CHOICES, voiceSettingsOf } from "@chitti/core/voice.logic";
import { CreditCard, FileCheck, Send, ShieldCheck, Trash } from "lucide-react";
import { useChitti } from "../../lib/store";
import { useSave } from "../../lib/useSave";
import { ActRow, Group, PickRow, Problem, Row } from "../../ui/kit";
import { useConnections } from "../connections/useConnections";

export const useGrants = (bot: Bot) => {
  const { state } = useChitti();
  return botGrants(state, bot, useConnections());
};

export function DoesWithoutAsking({ bot }: { bot: Bot }) {
  const grants = useGrants(bot);
  const { off, problem, save } = useSave();
  return (
    <>
      <Group
        label="You said yes to these"
        help={grants.length ? "When you tap Always allow on something it asks, it shows up here." : undefined}
      >
        {grants.length ? (
          grants.map(({ key, what, where, remove }) => (
            <Row
              key={key}
              icon={ShieldCheck}
              title={what}
              sub={where}
              end={
                <button
                  type="button"
                  className="ksmall"
                  disabled={off}
                  aria-label={`Ask me again: ${what}, ${where}`}
                  onClick={() => save(remove)}
                >
                  Ask me
                </button>
              }
            />
          ))
        ) : (
          <p className="none">Nothing yet. When you tap Always allow on something it asks, it shows up here.</p>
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
