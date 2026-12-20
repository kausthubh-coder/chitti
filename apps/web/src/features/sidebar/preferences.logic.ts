import type { Bot } from "@chitti/core/protocol";

type Identity = Pick<Bot, "id" | "createdAt">;
type Entry = { status: string; state: { bot: Identity } };
export type Preferences = { pins: string[]; hidden: string[] };
export const botKey = (bot: Identity) => `${bot.id}@${bot.createdAt}`;

export function readPreferences(raw: string | null): Preferences {
  const ids = (value: unknown) =>
    Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === "string"))] : [];
  try {
    const data = JSON.parse(raw ?? "null");
    const pins = ids(data?.pins);
    return { pins, hidden: ids(data?.hidden).filter((v) => !pins.includes(v)) };
  } catch {
    return { pins: [], hidden: [] };
  }
}

export function preferBot(prefs: Preferences, bot: Identity, change: "pin" | "hide" | "normal"): Preferences {
  const id = botKey(bot);
  const pins = prefs.pins.filter((v) => v !== id);
  const hidden = prefs.hidden.filter((v) => v !== id);
  if (change === "pin") pins.push(id);
  if (change === "hide") hidden.push(id);
  return { pins, hidden };
}

export function arrangeSidebar<T extends Entry>(ordered: readonly T[], prefs: Preferences, showHidden: boolean) {
  const order = new Map(prefs.pins.map((key, index) => [key, index]));
  const hidden = new Set(prefs.hidden);
  const rank = (row: T) => order.get(botKey(row.state.bot)) ?? order.size;
  const hiddenRows = ordered.filter((row) => row.status !== "need" && hidden.has(botKey(row.state.bot)));
  const bots = ordered.filter((row) => showHidden || !hiddenRows.includes(row));
  const groups = new Map(ordered.map((row) => [row.status, 0]));
  let i = 0;
  for (const status of groups.keys()) groups.set(status, i++);
  bots.sort((a, b) => groups.get(a.status)! - groups.get(b.status)! || rank(a) - rank(b));
  return { bots, hiddenCount: hiddenRows.length };
}

export function movePin(prefs: Preferences, from: Entry, to: Entry | undefined) {
  if (!to || from.status !== to.status) return prefs;
  const pins = prefs.pins.slice();
  const key = botKey(from.state.bot);
  const index = pins.indexOf(key);
  const next = pins.indexOf(botKey(to.state.bot));
  if (index < 0 || next < 0 || next === index) return prefs;
  pins.splice(index, 1);
  pins.splice(next, 0, key);
  return { ...prefs, pins };
}
