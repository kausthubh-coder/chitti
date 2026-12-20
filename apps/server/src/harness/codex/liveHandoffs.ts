import type { VoiceHandoff } from "../../calls/voice.ts";

const words = (text: string) =>
  text
    .trim()
    .replace(/[.!?,]+$/u, "")
    .replace(/\s+/gu, " ")
    .toLowerCase();

export class LiveHandoffs {
  private seen = new Map<string, VoiceHandoff>();
  private pending?: { words: string; handoff: VoiceHandoff };
  private next?: VoiceHandoff;
  private lastWords?: string;
  private turns = new Map<string, VoiceHandoff>();
  private waiting = new Set<VoiceHandoff>();

  requested(item: Record<string, unknown>) {
    const { handoff_id: id, input_transcript: input, active_transcript: history } = item;
    if (typeof id !== "string" || !id || typeof input !== "string" || !input.trim() || input.length > 12000) return;
    const last = Array.isArray(history) ? history.at(-1) : null;
    if (last?.role !== "user" || typeof last.text !== "string" || words(input) !== words(last.text)) return;
    const key = words(input);
    const handoff =
      this.seen.get(id) ??
      (this.pending?.words === key ? this.pending.handoff : { awaitingTranscript: key !== this.lastWords });
    this.seen.set(id, handoff);
    this.pending = { words: key, handoff };
    this.next = handoff;
  }

  transcript(text: string) {
    this.lastWords = words(text);
    const pending = this.pending;
    this.pending = undefined;
    if (!pending || this.lastWords !== pending.words) {
      pending?.handoff.respond?.(null);
      return;
    }
    pending.handoff.awaitingTranscript = false;
    return pending.handoff;
  }

  started(turn: string) {
    if (this.next) this.turns.set(turn, this.next);
    this.next = undefined;
  }

  forTurn(turn: unknown) {
    return typeof turn === "string" ? this.turns.get(turn) : undefined;
  }

  async waitForAnswer(turn: unknown, timeout = 60_000, stillListening?: () => void, transcriptWait = 1_500) {
    const handoff = this.forTurn(turn);
    if (!handoff || handoff.respond) return null;
    const reply = Promise.withResolvers<string | null>();
    this.waiting.add(handoff);
    handoff.respond = (update) => {
      if (update !== null && handoff.awaitingTranscript) return false;
      if (!this.waiting.delete(handoff)) return false;
      reply.resolve(update);
      return true;
    };
    const prompt =
      stillListening &&
      setTimeout(() => {
        if (handoff.awaitingTranscript && this.waiting.has(handoff)) stillListening();
      }, transcriptWait);
    const missingTranscript = setTimeout(() => {
      if (handoff.awaitingTranscript) handoff.respond?.(null);
    }, 6_000);
    const deadline = setTimeout(() => handoff.respond?.(null), timeout);
    try {
      return await reply.promise;
    } finally {
      clearTimeout(deadline);
      clearTimeout(missingTranscript);
      if (prompt) clearTimeout(prompt);
    }
  }

  close() {
    for (const handoff of this.waiting) handoff.respond?.(null);
  }

  finished(turn: string) {
    this.turns.get(turn)?.respond?.(null);
    this.turns.delete(turn);
  }
}
