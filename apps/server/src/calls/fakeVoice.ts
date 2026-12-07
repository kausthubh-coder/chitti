import type { Voice, VoiceEvent, VoiceStart } from "./voice.ts";

export const FAKE_ANSWER = "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=chitti fake call\r\n";

export class FakeVoice implements Voice {
  started: VoiceStart[] = [];
  audio: { data: string; samplesPerChannel: number }[] = [];
  spoken: string[] = [];
  notes: string[] = [];
  stopped: string[] = [];
  failWith: string | null = null;
  private listeners = new Map<string, (event: VoiceEvent) => void>();

  async start(start: VoiceStart, on: (event: VoiceEvent) => void) {
    if (this.failWith) throw new Error(this.failWith);
    this.started.push(start);
    const session = start.thread.session ?? `fake-thread-${this.started.length}`;
    this.listeners.set(session, on);
    if (!start.thread.session) on({ type: "session", session });
    return { sdp: FAKE_ANSWER, session };
  }

  async appendAudio(_session: string, data: string, samplesPerChannel: number) {
    this.audio.push({ data, samplesPerChannel });
  }

  async speak(_session: string, text: string) {
    this.spoken.push(text);
  }

  async note(_session: string, text: string) {
    this.notes.push(text);
  }

  async stop(session: string) {
    this.stopped.push(session);
    this.listeners.get(session)?.({ type: "closed", error: null });
    this.listeners.delete(session);
  }

  emit(session: string, event: VoiceEvent) {
    this.listeners.get(session)?.(event);
  }
}
