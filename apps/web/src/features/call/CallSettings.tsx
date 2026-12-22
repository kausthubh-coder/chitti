import { runningLines } from "@chitti/core/callRunning.logic";
import type { Bot, VoiceSettings } from "@chitti/core/protocol";
import { LANGUAGE_CHOICES, SPEED_CHOICES, VOICE_CHOICES, voiceSettingsOf } from "@chitti/core/voice.logic";
import { ChevronDown, ChevronsUpDown } from "lucide-react";
import { useEffect, useState } from "react";
import { client } from "../../lib/store";
import { calls } from "./callSession";
import { useCallSession } from "./useCall";

function Pick<T extends string>({
  label,
  value,
  choices,
  onPick,
}: {
  label: string;
  value: T;
  choices: { value: T; label: string }[];
  onPick: (value: T) => void;
}) {
  return (
    <label className="callpick">
      {label}
      <select value={value} onChange={(e) => onPick(e.target.value as T)}>
        {choices.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </select>
      <ChevronsUpDown className="i s" aria-hidden="true" />
    </label>
  );
}

function SoundOutput() {
  const output = calls.output();
  const [chosen, setChosen] = useState(output?.chosen());
  const [speakers, setSpeakers] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    const list = async () => {
      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      setSpeakers(
        devices
          .filter(({ kind, label }) => kind === "audiooutput" && label)
          .map(({ deviceId, label }) => ({
            value: deviceId,
            label: deviceId === "default" ? "Same as system" : label,
          })),
      );
    };
    list();
    navigator.mediaDevices.addEventListener?.("devicechange", list);
    return () => navigator.mediaDevices.removeEventListener?.("devicechange", list);
  }, []);
  if (!output || !chosen || speakers.length < 2) return null;
  return (
    <Pick
      label="Sound"
      value={chosen}
      choices={speakers}
      onPick={(id) =>
        output
          .use(id)
          .catch(() => {})
          .then(() => setChosen(output.chosen()))
      }
    />
  );
}

export function CallSettings({ bot }: { bot: Bot }) {
  const { running } = useCallSession();
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const settings = voiceSettingsOf(bot);
  const pick = async (change: Partial<VoiceSettings>) => {
    setProblem(null);
    const receipt = await client
      .send({ type: "bot.update", botId: bot.id, patch: { voiceSettings: { ...settings, ...change } } })
      .catch(() => null);
    if (!receipt?.ok) setProblem("That didn't save. Try again.");
  };
  return (
    <section className="callsettings" aria-label="Sound and voice">
      <SoundOutput />
      <Pick label="Voice" value={settings.voice} choices={VOICE_CHOICES} onPick={(voice) => pick({ voice })} />
      <Pick label="Speed" value={settings.speed} choices={SPEED_CHOICES} onPick={(speed) => pick({ speed })} />
      <Pick
        label="Language"
        value={settings.language}
        choices={LANGUAGE_CHOICES}
        onPick={(language) => pick({ language })}
      />
      {problem ? (
        <p className="callproblem" role="alert">
          {problem}
        </p>
      ) : null}
      {running ? (
        <>
          <button type="button" className="callpick" aria-expanded={open} onClick={() => setOpen(!open)}>
            How it's running
            <ChevronDown className="i s" aria-hidden="true" />
          </button>
          {open ? (
            <p className="callrunning">
              {runningLines(running).map((line) => (
                <span key={line}>{line}</span>
              ))}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
