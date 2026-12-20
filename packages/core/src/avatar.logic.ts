import { openHandoffs } from "./chat.logic.ts";
import type { BotState } from "./protocol.ts";
import { type BotSummary, summarize } from "./state.logic.ts";

export type AvatarFace =
  | "resting"
  | "thinking"
  | "working"
  | "helpers"
  | "need"
  | "calling"
  | "listening"
  | "speaking"
  | "error"
  | "offline";

export function avatarFace(s: BotState, summary: BotSummary = summarize(s)): AvatarFace {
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
    if (shown) return "working";
    return openHandoffs(s, "helped").length ? "helpers" : "thinking";
  }
  const said = s.items.findLast((i) => i.kind === "bot" || i.kind === "error" || i.kind === "user");
  return said?.kind === "error" ? "error" : "resting";
}

export function workingFace(s: BotState): AvatarFace {
  const face = avatarFace(s);
  return face === "thinking" || face === "helpers" || face === "listening" ? face : "working";
}

const QUIET_WHEN_OFFLINE: ReadonlySet<AvatarFace> = new Set([
  "resting",
  "thinking",
  "working",
  "helpers",
  "listening",
  "speaking",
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

export type Paint = "white" | "ink" | "body";

export type Shape =
  | { el: "circle"; cx: number; cy: number; r: number; fill: Paint }
  | { el: "ellipse"; cx: number; cy: number; rx: number; ry: number; fill: Paint }
  | { el: "fill"; d: string; fill: Paint }
  | { el: "line"; d: string; stroke: Paint; width: number };

export type FaceGeometry = {
  whites: Shape[];
  pupils: Shape[];
  over: Shape[];
  marks: Shape[];
  mouth: { cx: number; cy: number; rx: number; ry: number } | null;
};

const open = (cy: number, dx = 0, dy = 0, r = 1.2): Pick<FaceGeometry, "whites" | "pupils"> => ({
  whites: [
    { el: "ellipse", cx: 8.8, cy: 11, rx: 2.3, ry: 2.7, fill: "white" },
    { el: "ellipse", cx: 15.2, cy: 11, rx: 2.3, ry: 2.7, fill: "white" },
  ],
  pupils: [
    { el: "circle", cx: 8.8 + dx, cy: cy + dy, r, fill: "ink" },
    { el: "circle", cx: 15.2 + dx, cy: cy + dy, r, fill: "ink" },
  ],
});

const HAPPY: Shape = { el: "line", d: "M6.6 12q2.2-2.8 4.4 0M13 12q2.2-2.8 4.4 0", stroke: "ink", width: 1.6 };
const CLOSED: Shape = { el: "line", d: "M6.7 11.8q2.1 1.1 4.2 0M13.1 11.8q2.1 1.1 4.2 0", stroke: "ink", width: 1.5 };
const WIDE: Pick<FaceGeometry, "whites" | "pupils"> = {
  whites: [
    { el: "circle", cx: 8.6, cy: 11.2, r: 2.9, fill: "white" },
    { el: "circle", cx: 15.4, cy: 11.2, r: 2.9, fill: "white" },
  ],
  pupils: [
    { el: "circle", cx: 8.6, cy: 11.2, r: 1.5, fill: "ink" },
    { el: "circle", cx: 15.4, cy: 11.2, r: 1.5, fill: "ink" },
  ],
};
const RAISED: Shape = { el: "line", d: "M6.4 6.5q2-1.3 4 0M13.6 6.5q2-1.3 4 0", stroke: "ink", width: 1.3 };
const FOCUS_LIDS: Shape[] = [
  { el: "fill", d: "M5.9 7.4H11.7V9.8Q8.8 9.2 5.9 9.7ZM18.1 7.4H12.3V9.8Q15.2 9.2 18.1 9.7Z", fill: "body" },
  { el: "line", d: "M6.3 9.7Q8.8 9.1 11.3 9.8M17.7 9.7Q15.2 9.1 12.7 9.8", stroke: "ink", width: 1.1 },
];
const MOUTH = { cx: 12, cy: 16.3, rx: 1.8, ry: 1.35 };

export function faceGeometry(face: AvatarFace): FaceGeometry {
  const none = { whites: [], pupils: [], over: [], marks: [], mouth: null };
  switch (face) {
    case "resting":
      return { ...none, marks: [HAPPY] };
    case "thinking":
      return { ...none, ...open(11, 0.2, -1.15) };
    case "working":
    case "helpers":
      return { ...none, ...open(11.7, 0, 0, 1.15), over: FOCUS_LIDS };
    case "need":
    case "calling":
      return { ...none, ...WIDE, marks: [RAISED] };
    case "listening":
      return { ...none, ...open(10.6) };
    case "speaking":
      return { ...none, marks: [HAPPY], mouth: MOUTH };
    case "error":
      return {
        whites: [
          { el: "circle", cx: 8.8, cy: 11.4, r: 2.1, fill: "white" },
          { el: "circle", cx: 15.2, cy: 11.4, r: 2.1, fill: "white" },
        ],
        pupils: [
          { el: "circle", cx: 8.8, cy: 12.1, r: 1.05, fill: "ink" },
          { el: "circle", cx: 15.2, cy: 12.1, r: 1.05, fill: "ink" },
        ],
        over: [],
        marks: [
          { el: "line", d: "M6.5 8.1l3.5-1.2M17.5 8.1l-3.5-1.2", stroke: "ink", width: 1.25 },
          { el: "line", d: "M9.8 16.6q1.1-.9 2.2 0t2.2 0", stroke: "ink", width: 1.2 },
        ],
        mouth: null,
      };
    case "offline":
      return { ...none, marks: [CLOSED] };
  }
}

export const VOICE_MOUTH = MOUTH;
export const VOICE_HAPPY = HAPPY;

export const SATELLITE = { orbit: 13.4, r: 2 };
export const SNOOZE_PATH = "M19.4 -1.6h2.8l-2.8 3h2.8";
export const CALL_ARCS = ["M23.4 8.6q1.5 3.4 0 6.8", "M25.9 6.6q2.6 5.4 0 10.8"] as const;

export const FULL_DETAIL_MIN = 28;

export type AvatarLoop = "drift" | "scan" | "ringing" | "talk";

export function avatarLoop(face: AvatarFace, size: number): AvatarLoop | null {
  if (size < FULL_DETAIL_MIN) return null;
  if (face === "thinking") return "drift";
  if (face === "working" || face === "helpers") return "scan";
  if (face === "calling") return "ringing";
  if (face === "speaking") return "talk";
  return null;
}

export type AvatarArrival = "pop" | "hop" | "shiver" | "settle";

export function avatarArrival(face: AvatarFace): AvatarArrival {
  if (face === "need" || face === "calling") return "hop";
  if (face === "error") return "shiver";
  if (face === "resting" || face === "offline") return "settle";
  return "pop";
}

export const blinks = (face: AvatarFace) =>
  face === "thinking" ||
  face === "working" ||
  face === "helpers" ||
  face === "need" ||
  face === "calling" ||
  face === "listening" ||
  face === "error";

export const showsDot = (face: AvatarFace) => face === "need" || face === "calling";
