import {
  type Bot,
  CALL_LANGUAGES,
  CALL_SPEEDS,
  CALL_VOICES,
  DEFAULT_VOICE_SETTINGS,
  type VoiceSettings,
} from "./protocol.ts";

export type VoiceChoice = VoiceSettings["voice"];

export function voiceLabel(voice: VoiceChoice): string {
  return voice === "auto" ? "Automatic" : voice[0]!.toUpperCase() + voice.slice(1);
}

export const voiceWord = (voice: VoiceChoice) => (voice === "auto" ? "Pick for me" : voiceLabel(voice));

export const VOICE_CHOICES: { value: VoiceChoice; label: string }[] = (["auto", ...CALL_VOICES] as const).map(
  (value) => ({ value, label: voiceLabel(value) }),
);

export const SPEED_CHOICES: { value: VoiceSettings["speed"]; label: string }[] = CALL_SPEEDS.map((value) => ({
  value,
  label: value[0]!.toUpperCase() + value.slice(1),
}));

const LANGUAGE_NAMES: Record<VoiceSettings["language"], string> = {
  auto: "Automatic",
  en: "English",
  es: "Spanish",
  fr: "French",
  de: "German",
  it: "Italian",
  pt: "Portuguese",
  hi: "Hindi",
  ta: "Tamil",
  ja: "Japanese",
  ko: "Korean",
  zh: "Chinese",
};

export function languageName(language: VoiceSettings["language"]): string {
  return LANGUAGE_NAMES[language];
}

export const LANGUAGE_CHOICES: { value: VoiceSettings["language"]; label: string }[] = (
  ["auto", ...CALL_LANGUAGES] as const
).map((value) => ({ value, label: languageName(value) }));

export function voiceSettingsOf(bot: Bot): VoiceSettings {
  return { ...DEFAULT_VOICE_SETTINGS, ...bot.voiceSettings };
}
