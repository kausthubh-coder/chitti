import { openHandoffs } from "./chat.logic.ts";
import type { BotState } from "./protocol.ts";
import { type BotSummary, summarize } from "./state.logic.ts";

export type AvatarFace =
  | "resting"
  | "hello"
  | "thinking"
  | "working"
  | "reading"
  | "helpers"
  | "need"
  | "calling"
  | "listening"
  | "speaking"
  | "finished"
  | "error"
  | "offline";

export function avatarFace(s: BotState, summary: BotSummary = summarize(s), unread = false): AvatarFace {
  if (summary.status === "need") {
    const ringing = s.call?.status === "ringing" ? s.items.find((i) => i.id === s.call?.id) : undefined;
    return ringing?.kind === "call" && ringing.from === "bot" ? "calling" : "need";
  }
  if (summary.status === "work") {
    if (s.call?.status === "live") return "listening";
    if (!s.turn) return "helpers";
    const started = s.turn.startedAt;
    const shown = s.items.some(
      (i) =>
        i.at >= started &&
        (i.kind === "steps" || i.kind === "bot" || (i.kind === "card" && i.card.type === "watch" && !i.answer)),
    );
    if (shown) return /^Read(ing)?\b/.test(summary.line) ? "reading" : "working";
    return openHandoffs(s, "helped").length ? "helpers" : "thinking";
  }
  const said = s.items.findLast((i) => i.kind === "bot" || i.kind === "error" || i.kind === "user");
  if (said?.kind === "error") return "error";
  return unread && said?.kind === "bot" ? "finished" : "resting";
}

export function workingFace(s: BotState): AvatarFace {
  const face = avatarFace(s);
  return face === "thinking" || face === "reading" || face === "helpers" || face === "listening" ? face : "working";
}

const QUIET_WHEN_OFFLINE: ReadonlySet<AvatarFace> = new Set([
  "resting",
  "hello",
  "thinking",
  "working",
  "reading",
  "helpers",
  "listening",
  "speaking",
  "finished",
]);

export function shownFace(face: AvatarFace, online: boolean): AvatarFace {
  return !online && QUIET_WHEN_OFFLINE.has(face) ? "offline" : face;
}

export const BLOBS = [
  "M12 1.8c5.6 0 10.2 3.9 10.2 10.1 0 6.1-4.4 10.3-10.2 10.3S1.8 18 1.8 11.9C1.8 5.7 6.4 1.8 12 1.8z",
  "M9 2h6q7 0 7 7v6q0 7-7 7H9q-7 0-7-7V9q0-7 7-7Z",
  "M2.1 13.9C2 9 6.5 2 12.5 1.6 17.6 1.3 22.3 9 22 14.4c-.4 5.7-4.5 7.2-10.2 7.2-5.3 0-9.7-2.5-9.7-7.7Z",
] as const;

export const blobPath = (blob: number) => BLOBS[blob] ?? BLOBS[0];

export const AVATAR_WHITE = "#fff";
export const AVATAR_INK = "#17140f";

export const showsDot = (face: AvatarFace) => face === "need" || face === "calling";
