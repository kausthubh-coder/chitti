import type { CallKeyView, CallRunning } from "./protocol.ts";

export const ELEVENLABS_KEY_SETUP = {
  url: "https://elevenlabs.io/app/developers/api-keys",
  steps: [
    "Create a key in ElevenLabs. Turn on ElevenAgents read and write, and Voices read.",
    "Give it a monthly credit limit. That's the most calls can use.",
    "Paste it here.",
  ],
};

export function untilWhen(at: number, now = Date.now()): string {
  const date = new Date(at);
  if (date.toDateString() === new Date(now).toDateString())
    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

const why = ({ why, until }: { why: string; until?: number }, now: number) =>
  `${why}${until ? ` until ${untilWhen(until, now)}` : ""}`;

export const CALL_SOUND = "Bots use the first voice that's ready. What you say goes to the company that runs it.";

export type VoiceRow = { name: string; line: string; key: boolean };

export function voiceRows(view: CallKeyView, now = Date.now()): VoiceRow[] {
  return view.voices.map(({ voice, cost, why: blocked, until }) => {
    const sentence = blocked ? why({ why: blocked.replace(/^is /, ""), until }, now) : "Ready";
    return {
      name: voice,
      line: [`${sentence[0]!.toUpperCase()}${sentence.slice(1)}`, ...(cost ? [cost] : [])].join(". "),
      key: voice === "ElevenLabs",
    };
  });
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

export function runningLines(running: CallRunning, now = Date.now()): string[] {
  const { voice, thinks, model, skipped, answeredMs, firstSoundMs } = running;
  const first = skipped[0];
  const speaks = thinks ? `${thinks} talks, with ${voice}${voice.endsWith("s") ? "'" : "'s"} voice` : `${voice} speaks`;
  const times = [
    ...(answeredMs === undefined ? [] : [`Picked up in ${seconds(answeredMs)}`]),
    ...(answeredMs === undefined || firstSoundMs === null ? [] : [`last answer in ${seconds(firstSoundMs)}`]),
  ];
  return [
    `${speaks}${model ? `, ${model} does the work` : ""}`,
    ...(times.length ? [times.join(", ")] : []),
    ...(first ? [`${first.voice} ${why(first, now)}`] : []),
  ];
}
