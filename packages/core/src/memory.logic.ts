import { type AppState, type Fact, type MemoryImportSaved, TEAM } from "./protocol.ts";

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
