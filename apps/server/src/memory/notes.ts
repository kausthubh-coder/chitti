import { decide } from "../commands/commands.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import { chatSince, type Note, notesDue, notesPrompt, parseNotes } from "./notes.logic.ts";
import type { Ask } from "./tidy.ts";

export function createNoteTaker(log: EventLog, ask: Ask, newId: () => string) {
  const save = (botId: string, note: Note, now: number) => {
    const source = note.said ? "you said it in chat" : "learned from chat";
    if (note.replaces) {
      log.append(
        ...decide(
          log.state(),
          { type: "fact.update", factId: note.replaces, patch: { text: note.text, source, until: note.until } },
          now,
          newId,
        ),
        {
          type: "item.added",
          item: { id: newId(), botId, at: now, kind: "note", text: `Updated memory: ${note.text}` },
        },
      );
      return;
    }
    const factId = newId();
    log.append(
      {
        type: "fact.added",
        fact: {
          id: factId,
          scope: note.scope,
          text: note.text,
          source,
          at: now,
          pinned: false,
          ...(note.until == null ? {} : { until: note.until }),
        },
      },
      {
        type: "item.added",
        item: { id: newId(), botId, at: now, kind: "note", text: `Remembered: ${note.text}`, factId },
      },
    );
  };

  return async function takeNotes(now = Date.now()) {
    const { start, due } = notesDue(log.state(), now);
    for (const { botId, through } of start) log.append({ type: "memory.noted", botId, through });
    let saved = 0;
    for (const botId of due) {
      const chat = chatSince(log.state(), botId);
      const until = chat.at(-1)?.at ?? now;
      try {
        const notes = parseNotes(await ask(notesPrompt(log.state(), botId, chat, now)), log.state(), botId, chat);
        for (const note of notes) {
          try {
            save(botId, note, now);
            saved++;
          } catch {}
        }
      } finally {
        log.append({ type: "memory.noted", botId, through: until });
      }
    }
    return saved;
  };
}
