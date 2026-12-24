import { botName } from "@chitti/core/bots.logic";
import { plainMarkdown } from "@chitti/core/markdown.logic";
import type { BotState, VoiceSettings } from "@chitti/core/protocol";

export const WAVE_BARS = 40;

const SPEAKERS = {
  auto: "af_heart",
  cove: "am_michael",
  juniper: "af_bella",
  maple: "af_heart",
  spruce: "am_fenrir",
  ember: "am_puck",
  vale: "bf_emma",
  breeze: "af_aoede",
  arbor: "bm_george",
  sol: "af_nicole",
} as const satisfies Record<VoiceSettings["voice"], string>;

const SPEEDS: Record<VoiceSettings["speed"], number> = { slower: 0.88, normal: 1, faster: 1.15 };

export type SpeakJob = { text: string; speaker: (typeof SPEAKERS)[VoiceSettings["voice"]]; speed: number; wav: string };

export function speakerFor(settings: VoiceSettings): Pick<SpeakJob, "speaker" | "speed"> {
  return { speaker: SPEAKERS[settings.voice], speed: SPEEDS[settings.speed] };
}

export function sayable(text: string): string {
  return text
    .replace(/https?:\/\/\S+/gu, "the link")
    .replace(/[*_`#>|]/gu, "")
    .replace(/[ \t]+/gu, " ")
    .trim();
}

export function mostlyEnglishLetters(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  const latin = text.match(/\p{Script=Latin}/gu) ?? [];
  return letters.length > 0 && latin.length / letters.length > 0.8;
}

export function waveOf(sound: Float32Array): number[] {
  const step = sound.length / WAVE_BARS;
  const loud = Array.from({ length: WAVE_BARS }, (_, bar) => {
    const part = sound.subarray(Math.floor(bar * step), Math.floor((bar + 1) * step));
    return Math.sqrt(part.reduce((sum, sample) => sum + sample * sample, 0) / Math.max(1, part.length));
  });
  const peak = Math.max(...loud, 0.001);
  return loud.map((level) => Math.round((level / peak) * 100) / 100);
}

const SILENT_BELOW = 0.01;
const HINT_CHARS = 300;

export function samplesOf(wav: Buffer): Float32Array {
  const at = wav.indexOf("data") + 8;
  const sound = new Float32Array(Math.floor((wav.length - at) / 2));
  for (let i = 0; i < sound.length; i++) sound[i] = wav.readInt16LE(at + i * 2) / 32_768;
  return sound;
}

export const isSilent = (sound: Float32Array): boolean => sound.every((sample) => Math.abs(sample) < SILENT_BELOW);

export function hearingHint(s: Pick<BotState, "bot" | "items">): string {
  const said = s.items.findLast((item) => item.kind === "bot");
  return `Chitti, Kausthubh, ${botName(s.bot)}. ${said?.kind === "bot" ? plainMarkdown(said.text).slice(0, HINT_CHARS) : ""}`.trim();
}

export const writtenWords = (out: string): string => out.replace(/\s+/gu, " ").trim();
