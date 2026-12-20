import type { CallSpeaker, Step } from "@chitti/core/protocol";
import type { CallVoice, ContextItem } from "./calls.logic.ts";

export type VoiceThread = {
  session: string | null;
  cwd: string;
  instructions: string;
};

export type VoiceHandoff = {
  receipt?: Promise<boolean>;
  awaitingTranscript?: boolean;
  respond?: (update: string | null) => boolean;
};

export type VoiceStart = {
  thread: VoiceThread;
  sdp: string;
  prompt: string;
  coordinate: (task: string, handoff?: VoiceHandoff) => Promise<boolean>;
  context: ContextItem[];
  voice: CallVoice;
  callId: string;
};

export type VoiceEvent =
  | { type: "session"; session: string }
  | { type: "caption"; role: CallSpeaker; text: string }
  | { type: "said"; id?: string; role: CallSpeaker; text: string; handoff?: VoiceHandoff }
  | { type: "step"; step: Step }
  | { type: "worked"; text: string }
  | { type: "closed"; error: string | null };

export interface Voice {
  prepare(thread: VoiceThread): Promise<string>;
  start(start: VoiceStart, on: (event: VoiceEvent) => void): Promise<{ sdp: string; session: string }>;
  speak(session: string, text: string): Promise<void>;
  note(session: string, text: string): Promise<void>;
  stop(session: string): Promise<void>;
}
