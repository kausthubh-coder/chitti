import { type AppState, type Fact, TEAM, type TidyProposal } from "@chitti/core/protocol";

export const FACTS_IN_PROMPT = 60;

const normal = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export function scopesFor(state: AppState, botId: string): Set<string> {
  return new Set([TEAM, botId, ...(state.bots[botId]?.bot.memoryFrom ?? [])]);
}

export function factsFor(state: AppState, botId: string): Fact[] {
  const scopes = scopesFor(state, botId);
  return Object.values(state.facts)
    .filter((f) => scopes.has(f.scope))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.at - a.at)
    .slice(0, FACTS_IN_PROMPT);
}

export function isDuplicate(state: AppState, scope: string, text: string) {
  const n = normal(text);
  return Object.values(state.facts).some((f) => (f.scope === scope || f.scope === TEAM) && normal(f.text) === n);
}

export function memoryBlock(facts: readonly Fact[]): string {
  if (!facts.length) return "";
  const lines = facts.map(
    (f) =>
      `- ${f.text} (${f.source}, ${new Date(f.at).toISOString().slice(0, 10)}${f.scope === TEAM ? ", shared" : ""})`,
  );
  return `\n\nWhat you remember (each with its source and date; newer beats older):\n${lines.join("\n")}`;
}

export function recall(state: AppState, botId: string, query: string, limit = 12): Fact[] {
  const words = normal(query)
    .split(" ")
    .filter((w) => w.length > 2);
  const scopes = scopesFor(state, botId);
  const pool = Object.values(state.facts).filter((f) => scopes.has(f.scope));
  if (!words.length) return pool.slice(0, limit);
  return pool
    .map((f) => ({ f, hits: words.filter((w) => normal(f.text).includes(w)).length }))
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits || b.f.at - a.f.at)
    .slice(0, limit)
    .map((x) => x.f);
}

export function tidyPrompt(facts: readonly Fact[]): string {
  return [
    "You tidy a personal assistant's memory. Below are facts, each with an id, a scope and a source.",
    "Propose only clear improvements: merge facts that say the same thing, forget facts that a newer fact contradicts, rewrite a fact that is confusing.",
    "Never merge facts from different scopes. Prefer fewer, better proposals. Propose nothing if the memory is fine.",
    'Answer with JSON only: {"proposals":[{"kind":"merge"|"forget"|"rewrite","factIds":["..."],"text":"the merged or rewritten fact, or null for forget","reason":"one short sentence"}]}',
    "",
    ...facts.map((f) => `${f.id} [${f.scope}] (${f.source}, ${new Date(f.at).toISOString().slice(0, 10)}): ${f.text}`),
  ].join("\n");
}

export function parseTidy(answer: string, state: AppState, newId: () => string, now: number): TidyProposal[] {
  const json = answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1);
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  const list = (raw as { proposals?: unknown }).proposals;
  if (!Array.isArray(list)) return [];
  const out: TidyProposal[] = [];
  for (const p of list as Record<string, unknown>[]) {
    const kind = p.kind;
    if (kind !== "merge" && kind !== "forget" && kind !== "rewrite") continue;
    const ids = Array.isArray(p.factIds)
      ? p.factIds.filter((id): id is string => typeof id === "string" && Boolean(state.facts[id]))
      : [];
    if (!ids.length || (kind === "merge" && ids.length < 2)) continue;
    if (new Set(ids.map((id) => state.facts[id]!.scope)).size > 1) continue;
    const text = typeof p.text === "string" && p.text.trim() ? p.text.trim() : null;
    if (kind !== "forget" && !text) continue;
    out.push({
      id: newId(),
      kind,
      factIds: ids,
      text: kind === "forget" ? null : text,
      reason: String(p.reason ?? ""),
      at: now,
    });
  }
  return out;
}
