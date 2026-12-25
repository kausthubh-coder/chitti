import { plainMarkdown } from "./markdown.logic.ts";
import type { CallLine, CallSpeaker, ChatItemOf } from "./protocol.ts";

export const SPOKEN_CHARS = 700;
const TO_SEE = /\]\(|https?:\/\/|```|^\s*\|.*\|\s*$|^\s*(?:[-*]|\d+\.) .+\n\s*(?:[-*]|\d+\.) /m;

export const showsInChat = (item: ChatItemOf<"bot">) =>
  item.privateToChat === true || TO_SEE.test(item.text) || plainMarkdown(item.text).length > SPOKEN_CHARS;

export const foldedIntoCall = (item: ChatItemOf<"bot">) => item.onCall !== undefined && !showsInChat(item);

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export const callOver = (item: ChatItemOf<"call">) => item.status !== "ringing" && item.status !== "live";

export function callLength(item: ChatItemOf<"call">): string {
  return clock(item.answeredAt && item.endedAt ? item.endedAt - item.answeredAt : 0);
}

export function callTitle(item: ChatItemOf<"call">, name: string): string {
  if (item.status === "ringing") return item.from === "bot" ? `${name} is calling` : "Calling…";
  if (item.status === "live") return "On a call";
  if (item.status === "missed") return "Missed call";
  if (item.status === "declined") return "Declined call";
  if (item.status === "failed") return "Call didn't connect";
  return `Voice call · ${callLength(item)}`;
}

export type CallPart = { label: "Asked" | "Decided" | "Done" | "Still open"; lines: string[] };

export function callParts({ summary, done }: ChatItemOf<"call">): CallPart[] {
  if (!summary) return done.length ? [{ label: "Done", lines: done }] : [];
  const parts: CallPart[] = [
    { label: "Asked", lines: summary.asked },
    { label: "Decided", lines: summary.decided },
    { label: "Done", lines: summary.done },
    { label: "Still open", lines: summary.open },
  ];
  return parts.filter(({ lines }) => lines.length > 0);
}

export function spokenItem(
  call: Pick<ChatItemOf<"call">, "id" | "botId">,
  index: number,
  line: CallLine,
): ChatItemOf<"user"> | ChatItemOf<"bot"> {
  const said = { id: `${index}-${call.id}`, botId: call.botId, at: line.at, text: line.text, spoken: true as const };
  return line.role === "you" ? { ...said, kind: "user" } : { ...said, kind: "bot", harness: "codex" };
}

export type VoiceSession = {
  lines: CallLine[];
  live: boolean;
  asked: string | null;
  answer: string | null;
};

export function voiceSession(item: ChatItemOf<"call">): VoiceSession | null {
  if (!item.assistant) return null;
  const lines = item.lines.filter((l) => !l.typed);
  const lastAsk = lines.findLastIndex((l) => l.role === "you");
  if (lastAsk < 0) return null;
  return {
    lines,
    live: item.status === "ringing" || item.status === "live",
    asked: lines[lastAsk]!.text,
    answer: lines.findLast((l, i) => i > lastAsk && l.role === "bot")?.text ?? null,
  };
}

export type CallVoiceState = "listening" | "hearing" | "thinking" | "speaking";

export function callVoiceLabel(voice: CallVoiceState, muted: boolean): string {
  if (muted) return "Muted";
  if (voice === "hearing") return "Listening to you";
  if (voice === "thinking") return "Thinking";
  if (voice === "speaking") return "Speaking";
  return "Listening";
}

export type CallCaptions = Partial<Record<CallSpeaker, string | null>>;
export type TranscriptLine = { role: CallSpeaker; text: string; live: boolean };

export function transcript(lines: CallLine[], captions: CallCaptions): TranscriptLine[] {
  const said = lines.filter((l) => !l.typed).map(({ role, text }) => ({ role, text, live: false }));
  const last = said.at(-1);
  const live = (["you", "bot"] as const).flatMap((role) => {
    const text = captions[role];
    return text && !(last?.role === role && last.text === text) ? [{ role, text, live: true }] : [];
  });
  return [...said, ...live];
}
