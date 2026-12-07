import type { CallSpeaker, Step } from "@chitti/core/protocol";
import type { ToolServer } from "../harness/harness.ts";
import type { CallVoice, ContextItem } from "./calls.logic.ts";

export type VoiceThread = {
  session: string | null;
  cwd: string;
  instructions: string;
  tools: ToolServer;
  browser: { socket: string } | null;
};

export type VoiceStart = {
  thread: VoiceThread;
  sdp: string;
  prompt: string;
  workerNote: string;
  context: ContextItem[];
  voice: CallVoice;
  callId: string;
};

export type VoiceEvent =
  | { type: "session"; session: string }
  | { type: "caption"; role: CallSpeaker; text: string }
  | { type: "said"; role: CallSpeaker; text: string }
  | { type: "step"; step: Step }
  | { type: "worked"; text: string }
  | { type: "closed"; error: string | null };

export interface Voice {
  start(start: VoiceStart, on: (event: VoiceEvent) => void): Promise<{ sdp: string; session: string }>;
  appendAudio(session: string, data: string, samplesPerChannel: number): Promise<void>;
  speak(session: string, text: string): Promise<void>;
  note(session: string, text: string): Promise<void>;
  stop(session: string): Promise<void>;
}
