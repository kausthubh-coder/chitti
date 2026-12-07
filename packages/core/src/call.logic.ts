import type { CallLine, CallSpeaker } from "./protocol.ts";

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
