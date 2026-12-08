import { nameOf } from "./bots.logic.ts";
import {
  type AppState,
  type Bot,
  type Fact,
  type MemoryImportDraft,
  type MemoryImportLeftOut,
  type MemoryImportSaved,
  TEAM,
} from "./protocol.ts";

export function currentMemoryImports(state: AppState, now: number): AppState {
  if (!Object.values(state.imports ?? {}).some((entry) => entry.expiresAt <= now)) return state;
  const imports = Object.fromEntries(Object.entries(state.imports ?? {}).filter(([, entry]) => entry.expiresAt > now));
  return { ...state, imports };
}

export function canUndoMemoryImport(state: AppState, saved: MemoryImportSaved, now: number): boolean {
  const ids = [...saved.summary.addedIds, ...saved.summary.replaced.map(({ before }) => before.id)];
  return (
    now < saved.expiresAt &&
    ids.length > 0 &&
    ids.every((id) => Object.hasOwn(state.facts, id) && (state.memoryChanges[id]?.seq ?? 0) <= saved.seq) &&
    saved.summary.replaced.every(({ before }) => before.scope === TEAM || Object.hasOwn(state.bots, before.scope))
  );
}

export function untilLabel(fact: Fact, now: number): string {
  if (fact.until == null) return "";
  const date = new Date(fact.until).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  return fact.until < now ? ` · ended ${date}` : ` · until ${date}`;
}

export type ImportRow = { key: string; text: string; notes: string[] };
export type ImportScope = { scope: string; name: string; color: Bot["color"] | null };
export type ImportGroup = ImportScope & { rows: ImportRow[] };

const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });

function importScope(state: AppState, scope: string): ImportScope {
  return scope === TEAM
    ? { scope, name: "Everyone", color: null }
    : { scope, name: nameOf(state, scope), color: state.bots[scope]?.bot.color ?? null };
}

function scopeOrder(state: AppState) {
  const order = [TEAM, ...Object.keys(state.bots)];
  return (scope: string) => (order.includes(scope) ? order.indexOf(scope) : order.length);
}

export function importLeftOutRow(entry: MemoryImportLeftOut, index: number): ImportRow {
  const key = `left-${index}`;
  switch (entry.reason) {
    case "secret":
      return {
        key,
        text: entry.count === 1 ? "1 fact" : `${entry.count} facts`,
        notes: [entry.count === 1 ? "holds a password or code" : "hold passwords or codes"],
      };
    case "empty":
      return { key, text: "An empty line", notes: ["nothing to save"] };
    case "duplicate":
      return { key, text: entry.text, notes: ["already have"] };
    case "scope-gone":
      return { key, text: entry.text, notes: ["its bot is gone"] };
    case "conflict-changed":
      return { key, text: entry.text, notes: ["the fact it replaces changed since"] };
    case "existing-newer":
      return { key, text: entry.text, notes: [`yours is newer: ${entry.existing.text}`] };
    case "same-date":
      return { key, text: entry.text, notes: [`same date as yours: ${entry.existing.text}`] };
  }
}

export function importPreview(state: AppState, draft: MemoryImportDraft) {
  const order = scopeOrder(state);
  const groups = new Map<string, ImportGroup>();
  const leftOut: MemoryImportLeftOut[] = [];
  for (const item of draft.items) {
    const { text, scope, conflict } = item;
    if (conflict && (state.memoryChanges[conflict.existing.id]?.seq ?? 0) !== conflict.existingSeq)
      leftOut.push({ reason: "conflict-changed", text, scope });
    else if (scope !== TEAM && !Object.hasOwn(state.bots, scope)) leftOut.push({ reason: "scope-gone", text, scope });
    else if (conflict && conflict.newer !== "imported")
      leftOut.push({
        reason: conflict.newer === "existing" ? "existing-newer" : "same-date",
        text,
        scope,
        existing: conflict.existing,
      });
    else {
      const group = groups.get(scope) ?? { ...importScope(state, scope), rows: [] };
      group.rows.push({
        key: item.id,
        text,
        notes: [
          ...(conflict ? [`Replaces: ${conflict.existing.text}`] : []),
          ...(item.until == null ? [] : [`until ${day(item.until)}`]),
        ],
      });
      groups.set(scope, group);
    }
  }
  const sorted = [...groups.values()].sort((a, b) => order(a.scope) - order(b.scope));
  return {
    groups: sorted,
    saving: sorted.reduce((sum, group) => sum + group.rows.length, 0),
    leftOut: [...leftOut, ...draft.leftOut].map(importLeftOutRow),
  };
}

export function importSummary(state: AppState, saved: MemoryImportSaved) {
  const order = scopeOrder(state);
  const scopes = Object.entries(saved.summary.byScope)
    .map(([scope, count]) => ({ ...importScope(state, scope), count }))
    .sort((a, b) => order(a.scope) - order(b.scope));
  return {
    saved: scopes.reduce((sum, scope) => sum + scope.count, 0),
    scopes,
    replaced: saved.summary.replaced.map(({ before, after }) => ({
      key: after.id,
      text: after.text,
      notes: [`Replaces: ${before.text}`],
    })),
    leftOut: saved.summary.leftOut.map(importLeftOutRow),
  };
}

export function latestImportDraft(state: AppState, now: number) {
  return Object.values(state.imports ?? {})
    .flatMap((entry) => (entry.status === "draft" && entry.expiresAt > now ? [entry] : []))
    .sort((a, b) => b.readAt - a.readAt)[0];
}
