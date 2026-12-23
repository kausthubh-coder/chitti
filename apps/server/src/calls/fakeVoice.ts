import { samplesIn } from "./pcm.logic.ts";
import { type Blocked, type Voice, VoiceBlocked, type VoiceBrief, type VoiceEvent, type VoiceLine } from "./voice.ts";

export function tone(ms: number, level = 9_000): Int16Array {
  return Int16Array.from({ length: samplesIn(ms) }, (_, i) => Math.round(level * Math.sin(i * 0.115)));
}

export class FakeVoice implements Voice {
  readonly cost = null;
  readonly thinks = null;
  readonly briefs: VoiceBrief[] = [];
  readonly said: string[] = [];
  readonly notes: string[] = [];
  heard = 0;
  lines = 0;
  out: Blocked | null = null;
  failing: Blocked | null = null;
  soundMs = 60;
  saysOpener = false;
  onSay: ((text: string) => string | null) | null = null;
  private on: ((event: VoiceEvent) => void) | null = null;

  constructor(
    readonly name = "codex",
    readonly label = "Codex",
  ) {}

  async blocked() {
    return this.out;
  }

  async open(brief: VoiceBrief, on: (event: VoiceEvent) => void): Promise<VoiceLine> {
    this.briefs.push(brief);
    if (this.failing) throw new VoiceBlocked(this.failing);
    this.on = on;
    this.lines++;
    if (this.saysOpener && brief.opener) setTimeout(() => this.speaks(brief.opener!), 10);
    return {
      saysOpener: this.saysOpener,
      hear: (pcm) => {
        this.heard += pcm.length;
      },
      say: (text) => {
        this.said.push(text);
        const spoken = this.onSay ? this.onSay(text) : text;
        if (spoken !== null) queueMicrotask(() => this.speaks(spoken));
      },
      note: (text) => {
        this.notes.push(text);
      },
      close: () => {
        this.lines--;
        if (this.on === on) this.on = null;
      },
    };
  }

  emit(event: VoiceEvent) {
    this.on?.(event);
  }

  speaks(text: string) {
    this.emit({ type: "caption", role: "bot", text });
    this.emit({ type: "audio", pcm: tone(this.soundMs) });
    this.emit({ type: "said", role: "bot", text });
  }

  hears(text: string) {
    this.emit({ type: "caption", role: "you", text });
    this.emit({ type: "said", role: "you", text });
  }

  dies(why = "stopped answering", until?: number) {
    this.lines--;
    const { on } = this;
    this.on = null;
    on?.({ type: "closed", blocked: { why, ...(until ? { until } : {}) } });
  }
}
