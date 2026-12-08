import type { EventBody, MemoryImportLeftOut, Receipt } from "@chitti/core/protocol";
import type { EventLog } from "../events/eventLog.ts";
import { IMPORT_LIFETIME_MS, type ImportRead, importSource } from "./import.logic.ts";
import { pairImportConflicts, proposeImportFacts } from "./importModel.ts";
import type { Ask } from "./tidy.ts";

export function importReceipt(commandId: string, event?: EventBody): Receipt {
  switch (event?.type) {
    case "memory.import.read":
      return { commandId, ok: true, memoryImport: { status: "draft", importId: event.draft.id } };
    case "memory.import.saved": {
      const { id, summary, expiresAt } = event.saved;
      const undoUntil = summary.addedIds.length || summary.replaced.length ? expiresAt : undefined;
      return { commandId, ok: true, memoryImport: { status: "saved", importId: id, summary, undoUntil } };
    }
    case "memory.import.recorded":
      return { commandId, ok: true, memoryImport: { status: "saved", summary: event.summary } };
    case "memory.import.undone":
      return { commandId, ok: true, memoryImport: { status: "undone", importId: event.importId } };
    default:
      return { commandId, ok: true };
  }
}

export function createMemoryImports(log: EventLog, ask: Ask, newId: () => string) {
  const pending = new Map<string, Promise<Receipt>>();
  let closed = false;

  async function propose(commandId: string, command: ImportRead): Promise<Receipt> {
    try {
      const prior = log.receipt(commandId);
      if (prior) {
        if (prior.ok) return importReceipt(commandId, log.commandEvent(commandId));
        return { commandId, ok: false, error: prior.error ?? "Import was rejected." };
      }
      const state = log.state();
      const readAt = Date.now();
      let source: ReturnType<typeof importSource>;
      try {
        source = importSource(command);
      } catch (error) {
        return { commandId, ok: false, error: error instanceof Error ? error.message : "Invalid import source." };
      }
      const { items, duplicates, omitted } = await proposeImportFacts(state, source.text, readAt, ask, newId);
      await pairImportConflicts(state, items, readAt, ask);
      if (closed) return { commandId, ok: false, error: "Chitti is restarting. Try again." };
      const leftOut: MemoryImportLeftOut[] = duplicates.map(({ text, scope }) => ({
        reason: "duplicate",
        text,
        scope,
      }));
      const secretCount = omitted + source.omitted;
      if (secretCount) leftOut.push({ reason: "secret", count: secretCount });
      const result = log.commit(commandId, () => [
        {
          type: "memory.import.read",
          draft: {
            id: newId(),
            source: source.source,
            readAt,
            expiresAt: Date.now() + IMPORT_LIFETIME_MS,
            items,
            leftOut,
          },
        },
      ]);
      return result.ok
        ? importReceipt(commandId, result.events.at(-1) ?? log.commandEvent(commandId))
        : { commandId, ok: false, error: result.error };
    } catch {
      return { commandId, ok: false, error: "Chitti couldn't read the import. Try again or split the source." };
    }
  }

  return {
    read(commandId: string, command: ImportRead) {
      const existing = pending.get(commandId);
      if (existing) return existing;
      const result = propose(commandId, command).finally(() => pending.delete(commandId));
      pending.set(commandId, result);
      return result;
    },
    close() {
      closed = true;
    },
  };
}
