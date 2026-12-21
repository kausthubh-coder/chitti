import { type EventBody, TEAM } from "@chitti/core/protocol";
import { decide } from "../commands/commands.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import { holdsImportSecret } from "./importSecrets.logic.ts";
import { isDuplicate, unconfirmed } from "./memory.logic.ts";
import { distinctNotes, NOTE_IDLE_MS, noteBatch, notesDue, notesPrompt, parseNotes } from "./notes.logic.ts";
import type { Ask } from "./tidy.ts";

export function workSource(log: EventLog, factId: string) {
  const fact = log.state().facts[factId];
  if (!fact?.workLog?.itemId || fact.scope === TEAM) return null;
  const item = log.botItem(fact.scope, fact.workLog.itemId);
  if (
    item?.kind !== "bot" ||
    !item.harness ||
    item.spoken ||
    item.privateToChat ||
    item.at !== fact.workLog.at ||
    holdsImportSecret(item.text) ||
    !item.text.replace(/\s+/g, " ").includes(fact.text)
  )
    return null;
  return { at: item.at, text: item.text };
}

export function createNoteTaker(log: EventLog, ask: Ask, newId: () => string) {
  const retryAt = new Map<string, number>();
  return async function takeNotes(now = Date.now()) {
    const { start, due } = notesDue(log.state(), now);
    for (const { botId, through } of start) log.append({ type: "memory.noted", botId, through });
    let saved = 0;
    const failures: string[] = [];
    for (const botId of due) {
      if ((retryAt.get(botId) ?? 0) > now) continue;
      const before = log.state();
      const bot = before.bots[botId];
      if (!bot || bot.turn || now - (bot.items.at(-1)?.at ?? now) < NOTE_IDLE_MS) continue;
      const { pages, known, through } = noteBatch(before, botId, now);
      if (!pages.length) continue;
      try {
        const notes = [];
        const stale = () => {
          const state = log.state();
          const current = state.bots[botId];
          return (
            !current ||
            current.createdSeq !== bot.createdSeq ||
            current.turn ||
            state.notedAt[botId] !== before.notedAt[botId] ||
            current.items.at(-1)?.id !== bot.items.at(-1)?.id
          );
        };
        for (const chat of pages) {
          const answer = await ask(notesPrompt(known, botId, chat, now, bot.bot.about));
          if (stale()) break;
          notes.push(...parseNotes(answer, before, botId, chat, known));
        }
        if (stale()) continue;
        const state = log.state();
        const events: EventBody[] = [];
        for (const note of distinctNotes(notes)) {
          if (note.workLog) {
            if (
              state.facts !== before.facts &&
              Object.values(state.memoryChanges).some(
                (change) => change.seq > before.seq && change.scopes.includes(`reader:${botId}`),
              )
            )
              continue;
            events.push({
              type: "fact.added",
              fact: {
                id: newId(),
                scope: botId,
                text: note.text,
                source: "work log",
                pinned: false,
                at: note.workLog.at,
                workLog: note.workLog,
              },
            });
            continue;
          }
          if (note.replaces && (state.memoryChanges[note.replaces]?.seq ?? 0) > before.seq) continue;
          if (state.facts !== before.facts && isDuplicate(state, note.scope, note.text, note.replaces ?? undefined))
            continue;
          const { source, quotedAt } = note;
          const old = note.replaces ? state.facts[note.replaces] : undefined;
          if (old && unconfirmed(old) && old.text === note.text && quotedAt !== undefined) {
            events.push({ type: "fact.updated", factId: old.id, patch: { source, at: quotedAt, until: note.until } });
            continue;
          }
          const command = note.replaces
            ? {
                type: "fact.update" as const,
                factId: note.replaces,
                patch: { text: note.text, source, until: note.until },
              }
            : {
                type: "fact.add" as const,
                scope: note.scope,
                text: note.text,
                source,
                ...(note.until == null ? {} : { until: note.until }),
              };
          events.push(...decide(state, command, note.quotedAt ?? now, newId));
        }
        log.append(...events, { type: "memory.noted", botId, through });
        saved += events.length;
        retryAt.delete(botId);
      } catch (error) {
        failures.push(`${botId}: ${error instanceof Error ? error.message : String(error)}`);
        retryAt.set(botId, now + NOTE_IDLE_MS);
      }
    }
    if (failures.length)
      throw new Error(`Could not read all chats for memory (${failures.join("; ")}). Will retry after ten minutes.`);
    return saved;
  };
}
