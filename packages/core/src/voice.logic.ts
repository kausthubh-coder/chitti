import { callTitle } from "./call.logic.ts";
import {
  type Bot,
  CALL_LANGUAGES,
  CALL_SPEEDS,
  CALL_VOICES,
  type CallLine,
  type ChatItem,
  type ChatItemOf,
  DEFAULT_VOICE_SETTINGS,
  VoiceSettings,
} from "./protocol.ts";

export type VoiceChoice = VoiceSettings["voice"];

export const PERSONA_MAX = 800;

export function voiceLabel(voice: VoiceChoice): string {
  return voice === "auto" ? "Automatic" : voice[0]!.toUpperCase() + voice.slice(1);
}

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

export type VoiceDraftCheck =
  | { changed: false }
  | { changed: true; error: string }
  | { changed: true; error: null; settings: VoiceSettings };

export function checkVoiceDraft(saved: VoiceSettings, draft: VoiceSettings): VoiceDraftCheck {
  const parsed = VoiceSettings.safeParse(draft);
  const persona = draft.persona.trim();
  if (draft.voice === saved.voice && persona === saved.persona) return { changed: false };
  if (!parsed.success)
    return {
      changed: true,
      error: persona.length > PERSONA_MAX ? `Keep the persona under ${PERSONA_MAX} characters.` : "Pick a voice.",
    };
  return { changed: true, error: null, settings: parsed.data };
}

export function voiceSummary(settings: VoiceSettings): string {
  const voice = settings.voice === "auto" ? "Automatic voice" : `${voiceLabel(settings.voice)} voice`;
  return settings.persona ? `${voice} · own persona` : voice;
}

export type Conversation = {
  id: string;
  kind: "call" | "assistant";
  title: string;
  at: number;
  preview: string | null;
  lines: CallLine[];
  done: string[];
  live: boolean;
  missed: boolean;
  canCallBack: boolean;
};

const isLive = (item: ChatItemOf<"call">) => item.status === "ringing" || item.status === "live";

function callConversation(item: ChatItemOf<"call">, name: string): Conversation {
  const missed = item.status === "missed" || item.status === "declined" || item.status === "failed";
  return {
    id: item.id,
    kind: "call",
    title: callTitle(item, name),
    at: item.at,
    preview: item.done[0] ?? item.lines.at(-1)?.text ?? item.reason,
    lines: item.lines,
    done: item.done,
    live: isLive(item),
    missed,
    canCallBack: !isLive(item),
  };
}

function assistantConversation(item: ChatItemOf<"call">): Conversation | null {
  if (!item.lines.length) return null;
  const asked = item.lines.findLast((l) => l.role === "you")?.text ?? null;
  return {
    id: item.id,
    kind: "assistant",
    title: "Assistant",
    at: item.at,
    preview: asked ?? item.lines.at(-1)!.text,
    lines: item.lines,
    done: item.done,
    live: isLive(item),
    missed: false,
    canCallBack: false,
  };
}

export function conversations(items: ChatItem[], name: string, archive: ChatItemOf<"call">[] = []): Conversation[] {
  const found = new Map<string, ChatItemOf<"call">>();
  for (const item of [...items, ...archive]) {
    if (item.kind === "call" && !found.has(item.id)) found.set(item.id, item);
  }
  return [...found.values()]
    .sort((a, b) => Number(isLive(b)) - Number(isLive(a)) || b.at - a.at || (b.endedSeq ?? 0) - (a.endedSeq ?? 0))
    .flatMap((item) => (item.assistant ? (assistantConversation(item) ?? []) : callConversation(item, name)));
}

export function dayLabel(at: number, now: number): string {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (at >= start.getTime()) return "Today";
  const yesterday = new Date(start);
  yesterday.setDate(yesterday.getDate() - 1);
  if (at >= yesterday.getTime()) return "Yesterday";
  const date = new Date(at);
  const sameYear = date.getFullYear() === start.getFullYear();
  return date.toLocaleDateString([], { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}
