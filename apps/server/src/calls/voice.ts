import type { CallSpeaker, VoiceSettings } from "@chitti/core/protocol";
import type { JobKind } from "./jobs.logic.ts";

export type Blocked = { why: string; until?: number; detail?: string };

export class VoiceBlocked extends Error {
  constructor(readonly blocked: Blocked) {
    super(blocked.why);
  }
}

export type VoiceBrief = { callId: string; botId: string; voice: string; prompt: string; opener: string | null } & Pick<
  VoiceSettings,
  "speed" | "language"
>;

export type VoiceEvent =
  | { type: "audio"; pcm: Int16Array }
  | { type: "flush" }
  | { type: "caption"; role: CallSpeaker; text: string }
  | { type: "said"; role: CallSpeaker; text: string }
  | { type: "handoff"; request: string; jobs?: string[]; kind?: JobKind }
  | { type: "aside" }
  | { type: "closed"; blocked: Blocked };

export type VoiceLine = {
  readonly saysOpener: boolean;
  hear(pcm: Int16Array): void;
  say(text: string, exact: boolean): void;
  note(text: string): void;
  close(): void;
};

export interface Voice {
  readonly name: string;
  readonly label: string;
  readonly thinks: string | null;
  readonly cost: string | null;
  blocked(): Promise<Blocked | null>;
  open(brief: VoiceBrief, on: (event: VoiceEvent) => void): Promise<VoiceLine>;
}
