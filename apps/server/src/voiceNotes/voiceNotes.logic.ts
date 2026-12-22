import type { VoiceSettings } from "@chitti/core/protocol";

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
