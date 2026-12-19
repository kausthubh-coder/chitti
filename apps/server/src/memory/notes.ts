import { decide } from "../commands/commands.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import { chatSince, NOTE_IDLE_MS, type Note, notesDue, notesPrompt, parseNotes } from "./notes.logic.ts";
import type { Ask } from "./tidy.ts";

export function createNoteTaker(log: EventLog, ask: Ask, newId: () => string) {
  const retryAt = new Map<string, number>();
  const save = (note: Note, now: number) => {
    const source = note.said ? "you said it in chat" : "learned from chat";
    if (note.replaces) {
      log.append(
        ...decide(
          log.state(),
          { type: "fact.update", factId: note.replaces, patch: { text: note.text, source, until: note.until } },
          now,
          newId,
        ),
      );
      return;
    }
    log.append({
      type: "fact.added",
      fact: {
        id: newId(),
        scope: note.scope,
        text: note.text,
        source,
        at: now,
        pinned: false,
        ...(note.until == null ? {} : { until: note.until }),
      },
    });
  };

  return async function takeNotes(now = Date.now()) {
    const { start, due } = notesDue(log.state(), now);
    for (const { botId, through } of start) log.append({ type: "memory.noted", botId, through });
    let saved = 0;
    let failures = 0;
    for (const botId of due) {
      if ((retryAt.get(botId) ?? 0) > now) continue;
      const chat = chatSince(log.state(), botId);
      const until = chat.at(-1)?.at ?? now;
      try {
        const notes = parseNotes(await ask(notesPrompt(log.state(), botId, chat, now)), log.state(), botId, chat);
        for (const note of notes) {
          try {
            save(note, now);
            saved++;
          } catch {}
        }
        retryAt.delete(botId);
        log.append({ type: "memory.noted", botId, through: until });
      } catch {
        failures++;
        retryAt.set(botId, now + NOTE_IDLE_MS);
      }
    }
    if (failures) throw new Error("Could not read all chats for memory. Will retry after ten minutes.");
    return saved;
  };
}
