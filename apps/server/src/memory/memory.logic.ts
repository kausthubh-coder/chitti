import { type AppState, type Fact, TEAM, type TidyProposal } from "@chitti/core/protocol";

export const MEMORY_PROMPT_TOKENS = 20_000;

const tokensIn = (text: string) => Math.ceil(text.length / 4);

const normal = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export function scopesFor(state: AppState, botId: string): Set<string> {
  return new Set([TEAM, botId, ...(state.bots[botId]?.bot.memoryFrom ?? [])]);
}

function readableFacts(state: AppState, botId: string): Fact[] {
  const scopes = scopesFor(state, botId);
  return Object.values(state.facts)
    .filter((f) => scopes.has(f.scope))
    .sort(factOrder);
}

export function factsFor(state: AppState, botId: string): Fact[] {
  const shown: Fact[] = [];
  let tokens = 0;
  for (const fact of readableFacts(state, botId)) {
    tokens += tokensIn(factLine(fact));
    if (tokens > MEMORY_PROMPT_TOKENS) break;
    shown.push(fact);
  }
  return shown;
}

const factOrder = (a: Fact, b: Fact) => Number(b.pinned) - Number(a.pinned) || b.at - a.at || a.id.localeCompare(b.id);

export function isDuplicate(state: AppState, scope: string, text: string, exceptId?: string) {
  const n = normal(text);
  return Object.values(state.facts).some(
    (f) => f.id !== exceptId && (f.scope === scope || f.scope === TEAM) && normal(f.text) === n,
  );
}

export function sensitiveFact(text: string) {
  return /\b\d{6}\b|\b\d{13,19}\b|password|passcode/i.test(text);
}

export function factLine(f: Fact): string {
  const date = new Date(f.at).toISOString().slice(0, 10);
  return `- [${f.id}] ${f.text} (scope: ${f.scope === TEAM ? "global" : f.scope}; source: ${f.source}; date: ${date}${f.pinned ? "; pinned" : ""})`;
}

export function memoryBlock(state: AppState, botId: string): string {
  const facts = factsFor(state, botId);
  const hidden = readableFacts(state, botId).length - facts.length;
  const global = facts.filter((f) => f.scope === TEAM).map(factLine);
  const own = facts.filter((f) => f.scope !== TEAM).map(factLine);
  return [
    "",
    "",
    "Global memory, shared by every bot (pinned first, then newest; newer beats older):",
    ...(global.length ? global : ["Nothing saved yet."]),
    "",
    "Bot memory: your own facts and those of bots you read from (pinned first, then newest; newer beats older):",
    ...(own.length ? own : ["Nothing saved yet."]),
    ...(hidden > 0 ? ["", `${hidden} older facts didn't fit here; use recall to find them.`] : []),
  ].join("\n");
}

const NOTE_CHANGES = 12;

export function memoryNote(state: AppState, botId: string, sinceEventId: number): string {
  const scopes = scopesFor(state, botId);
  const changed = Object.entries(state.memoryChanges)
    .filter(([, change]) => change.seq > sinceEventId && change.scopes.some((scope) => scopes.has(scope)))
    .sort((a, b) => b[1].seq - a[1].seq);
  if (!changed.length) return "";
  if (changed.length > NOTE_CHANGES)
    return `\n\nNew in memory since last turn. This replaces the memory you saw before; use recall for older facts.${memoryBlock(state, botId)}`;
  const lines = changed.map(([factId]) => {
    const fact = state.facts[factId];
    return fact && scopes.has(fact.scope) ? factLine(fact) : `- [${factId}] Removed from your memory; disregard it.`;
  });
  return `\n\nNew in memory since last turn (these replace earlier versions of the same ids):\n${lines.join("\n")}`;
}

export function recall(state: AppState, botId: string, query: string, limit = 12): Fact[] {
  const phrase = normal(query);
  const words = [...new Set(phrase.split(" ").filter(Boolean))];
  const scopes = scopesFor(state, botId);
  return Object.values(state.facts)
    .filter((f) => scopes.has(f.scope))
    .map((f) => {
      const text = normal(f.text);
      const tokens = text.split(" ");
      const wordScore = words.reduce(
        (sum, word) => sum + (tokens.includes(word) ? 4 : tokens.some((token) => token.startsWith(word)) ? 2 : 0),
        0,
      );
      return { f, score: wordScore + (phrase && text.includes(phrase) ? 6 : 0) };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || factOrder(a.f, b.f))
    .slice(0, limit)
    .map(({ f }) => f);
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
      ? [...new Set(p.factIds.filter((id): id is string => typeof id === "string" && Boolean(state.facts[id])))]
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
