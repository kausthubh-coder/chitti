const EMPTY_ANSWER = '{"facts":[],"changes":[],"conflicts":[]}';

function promptValue(prompt: string, label: string): unknown {
  const line = prompt.split("\n").find((entry) => entry.startsWith(`${label}: `));
  return line === undefined ? undefined : JSON.parse(line.slice(label.length + 2));
}

function scopeFor(line: string, bots: { id: string; name: string }[]) {
  const words = new Set(line.toLowerCase().match(/[a-z0-9-]+/g) ?? []);
  return bots.find((bot) => words.has(bot.id.toLowerCase()) || words.has(bot.name.toLowerCase()))?.id ?? "team";
}

function readSource(prompt: string) {
  const source = String(promptValue(prompt, "Source") ?? "");
  const bots = (promptValue(prompt, "Bots") ?? []) as { id: string; name: string }[];
  const facts = source
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*•+]|\d+[.)])\s*/, "").trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((text) => ({ text, scope: scopeFor(text, bots), sourceAt: null, until: null }));
  return JSON.stringify({ facts });
}

function subjectOf(text: string) {
  const match = /^(.+?)(?::|\s+(?:is|are|was|lives)\b)/i.exec(text);
  return match ? match[1]!.trim().toLowerCase() : null;
}

function pairConflicts(prompt: string) {
  const proposed = (promptValue(prompt, "Proposed facts") ?? []) as { id: string; text: string }[];
  const existing = (promptValue(prompt, "Existing facts") ?? []) as { id: string; text: string }[];
  const conflicts = proposed.flatMap((item) => {
    const subject = subjectOf(item.text);
    const match = existing.find((fact) => subject && subjectOf(fact.text) === subject && fact.text !== item.text);
    return match ? [{ itemId: item.id, factId: match.id }] : [];
  });
  return JSON.stringify({ conflicts });
}

export async function fakeAsk(prompt: string): Promise<string> {
  if (prompt.startsWith("Read this source for a personal assistant's memory.")) return readSource(prompt);
  if (prompt.startsWith("Compare proposed facts with existing facts")) return pairConflicts(prompt);
  return EMPTY_ANSWER;
}
