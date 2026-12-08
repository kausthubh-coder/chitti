import type { CallLine, CallSpeaker, ChatItemOf } from "./protocol.ts";

const minutes = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.round(s / 60)} min`;
};

export function callTitle(item: ChatItemOf<"call">, name: string): string {
  const length = item.answeredAt && item.endedAt ? minutes(item.endedAt - item.answeredAt) : "0 s";
  if (item.status === "ringing") return item.from === "bot" ? `${name} is calling` : "Calling…";
  if (item.status === "live") return "On a call";
  if (item.status === "missed") return "Missed call";
  if (item.status === "declined") return "Declined call";
  if (item.status === "failed") return "Call didn't connect";
  return `Call · ${length}`;
}

export function spokenItem(
  call: Pick<ChatItemOf<"call">, "id" | "botId">,
  index: number,
  line: CallLine,
): ChatItemOf<"user"> | ChatItemOf<"bot"> {
  const said = { id: `${call.id}-${index}`, botId: call.botId, at: line.at, text: line.text, spoken: true as const };
  return line.role === "you" ? { ...said, kind: "user" } : { ...said, kind: "bot", harness: "codex" };
}

export type CallPlace = "none" | "full" | "chat" | "elsewhere";

export function callPlace(
  call: { onCall: boolean; botId: string | null; full: boolean },
  openChat: string | null,
): CallPlace {
  if (!call.onCall || !call.botId) return "none";
  if (openChat !== call.botId) return "elsewhere";
  return call.full ? "full" : "chat";
}

export type CaptionLine = { role: CallSpeaker; text: string; live: boolean };

export function captionLines(
  lines: CallLine[],
  captions: Partial<Record<CallSpeaker, string>>,
): { earlier: CaptionLine | null; now: CaptionLine | null } {
  const last = (role: CallSpeaker) => lines.findLast((l) => l.role === role)?.text ?? "";
  const current: CallSpeaker = captions.bot ? "bot" : captions.you ? "you" : (lines.at(-1)?.role ?? "bot");
  const other: CallSpeaker = current === "bot" ? "you" : "bot";
  const nowText = captions[current] || last(current);
  const earlierText = last(other);
  return {
    earlier: earlierText ? { role: other, text: earlierText, live: false } : null,
    now: nowText ? { role: current, text: nowText, live: Boolean(captions[current]) } : null,
  };
}
