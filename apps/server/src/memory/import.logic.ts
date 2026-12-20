import { canUndoMemoryImport } from "@chitti/core/memory.logic";
import {
  type AppState,
  type Command,
  type EventBody,
  type Fact,
  MEMORY_IMPORT_BYTES,
  type MemoryImportDraft,
  type MemoryImportItem,
  type MemoryImportLeftOut,
  type MemoryImportSource,
  type MemoryImportSummary,
  TEAM,
} from "@chitti/core/protocol";
import { holdsImportSecret, redactImportSource } from "./importSecrets.logic.ts";
import { isDuplicate } from "./memory.logic.ts";

export const IMPORT_LIFETIME_MS = 3 * 24 * 60 * 60_000;
export type ImportRead = Extract<Command, { type: "memory.import.read" }>;
type ImportFact = Extract<Command, { type: "fact.import" }>["facts"][number];

export function importSource({ kind, name, text }: ImportRead) {
  if (Buffer.byteLength(text, "utf8") > MEMORY_IMPORT_BYTES) throw new Error("Import text must be at most 1 MB.");
  if (!text.trim()) throw new Error("Add some text to read first.");
  const basename = name?.split(/[/\\]/).at(-1)?.trim().replace(/\s+/g, " ");
  if (kind === "file" && basename && !/\.(?:md|markdown|txt|text)$/i.test(basename))
    throw new Error("Choose a Markdown or text file.");
  const fallback = kind === "assistant" ? "another assistant" : kind === "file" ? "notes file" : "pasted text";
  const source: MemoryImportSource = {
    kind,
    name: (kind !== "assistant" && basename && !holdsImportSecret(basename) ? basename : fallback).slice(0, 66),
  };
  return { source, ...redactImportSource(text) };
}

export function isImportScope(state: AppState, scope: string) {
  return scope === TEAM || Object.hasOwn(state.bots, scope);
}

export function isImportFactSafe(fact: Pick<Fact, "text" | "source" | "workLog">) {
  return !fact.workLog && !holdsImportSecret(fact.text) && !holdsImportSecret(fact.source);
}

export function conflictFor(
  state: AppState,
  item: MemoryImportItem,
  factId: string,
  readAt: number,
): NonNullable<MemoryImportItem["conflict"]> | undefined {
  if (!Object.hasOwn(state.facts, factId)) return;
  const existing = state.facts[factId]!;
  if ((existing.scope !== item.scope && existing.scope !== TEAM) || !isImportFactSafe(existing)) return;
  const at = item.sourceAt ?? readAt;
  return {
    existing,
    existingSeq: state.memoryChanges[factId]?.seq ?? 0,
    newer: at === existing.at ? "same-date" : at > existing.at ? "imported" : "existing",
  };
}

export function planFactImport(
  state: AppState,
  facts: readonly ImportFact[],
  newId: () => string,
  leftOut: MemoryImportLeftOut[] = [],
) {
  const working = { ...state, facts: { ...state.facts } };
  const events: EventBody[] = [];
  const counts = new Map<string, number>();
  const summary: MemoryImportSummary = { byScope: {}, addedIds: [], replaced: [], leftOut };
  const replaced = new Set<string>();
  for (const { replaces, ...item } of facts) {
    const { text, scope } = item;
    const before = replaces && Object.hasOwn(working.facts, replaces) ? working.facts[replaces] : undefined;
    if (!isImportFactSafe(item)) summary.leftOut.push({ reason: "secret", count: 1 });
    else if (!text.trim()) summary.leftOut.push({ reason: "empty", scope });
    else if (!isImportScope(state, scope)) summary.leftOut.push({ reason: "scope-gone", text, scope });
    else if (
      replaces &&
      (!before ||
        !isImportFactSafe(before) ||
        replaced.has(replaces) ||
        (before.scope !== scope && before.scope !== TEAM))
    )
      summary.leftOut.push({ reason: "conflict-changed", text, scope });
    else if (isDuplicate(working, scope, text)) summary.leftOut.push({ reason: "duplicate", text, scope });
    else if (before && item.at <= before.at)
      summary.leftOut.push({
        reason: item.at === before.at ? "same-date" : "existing-newer",
        text,
        scope,
        existing: before,
      });
    else {
      const saved = { ...item, id: before?.id ?? newId(), text: text.trim() };
      if (before) {
        saved.pinned = before.pinned;
        saved.until = saved.until ?? null;
        const { id: factId, ...patch } = saved;
        events.push({ type: "fact.updated", factId, patch });
        summary.replaced.push({ before, after: saved });
        replaced.add(factId);
      } else {
        events.push({ type: "fact.added", fact: saved });
        summary.addedIds.push(saved.id);
      }
      working.facts[saved.id] = saved;
      counts.set(scope, (counts.get(scope) ?? 0) + 1);
    }
  }
  summary.byScope = Object.fromEntries(counts);
  return { events, summary };
}

export function planLegacyImport(state: AppState, facts: ImportFact[], newId: () => string) {
  const invalid = facts.find((fact) => isImportFactSafe(fact) && !isImportScope(state, fact.scope));
  if (invalid) throw new Error(`There's no bot named ${invalid.scope}.`);
  return planFactImport(state, facts, newId);
}

export function planDraftCommit(state: AppState, draft: MemoryImportDraft, now: number, newId: () => string) {
  const facts: ImportFact[] = [];
  const leftOut = [...draft.leftOut];
  const items = draft.items.toSorted((a, b) => (b.sourceAt ?? draft.readAt) - (a.sourceAt ?? draft.readAt));
  for (const { conflict, text, scope, sourceAt, until } of items) {
    if (conflict && (state.memoryChanges[conflict.existing.id]?.seq ?? 0) !== conflict.existingSeq) {
      leftOut.push({ reason: "conflict-changed", text, scope });
      continue;
    }
    facts.push({
      text,
      scope,
      at: sourceAt ?? draft.readAt,
      source: `imported from ${draft.source.name}`,
      pinned: false,
      until,
      replaces: conflict?.existing.id,
    });
  }
  const { events, summary } = planFactImport(state, facts, newId, leftOut);
  return [
    ...events,
    {
      type: "memory.import.saved",
      saved: { id: draft.id, source: draft.source, expiresAt: now + IMPORT_LIFETIME_MS, summary },
    },
  ] satisfies EventBody[];
}

export function undoImport(state: AppState, importId: string, now: number): EventBody[] {
  const saved = state.imports?.[importId];
  if (saved?.status !== "saved" || !canUndoMemoryImport(state, saved, now))
    throw new Error("This import can no longer be undone.");
  return [
    ...saved.summary.addedIds.map((factId): EventBody => ({ type: "fact.removed", factId })),
    ...saved.summary.replaced.map(({ before }): EventBody => ({ type: "fact.added", fact: before })),
    { type: "memory.import.undone", importId },
  ];
}
