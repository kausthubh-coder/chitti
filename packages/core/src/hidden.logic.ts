import { isPinned } from "./bots.logic.ts";
import type { Bot } from "./protocol.ts";

type Identity = Pick<Bot, "id" | "createdAt">;
type Row = { status: string; state: { bot: Identity & Pick<Bot, "pinnedAt"> } };

export const botKey = (bot: Identity) => `${bot.id}@${bot.createdAt}`;

export function readHidden(raw: string | null, field = "hidden"): string[] {
  try {
    const saved: unknown = JSON.parse(raw ?? "null")?.[field];
    return Array.isArray(saved) ? [...new Set(saved.filter((v): v is string => typeof v === "string"))] : [];
  } catch {
    return [];
  }
}

export function hideBot(hidden: readonly string[], bot: Identity, hide: boolean): string[] {
  const rest = hidden.filter((key) => key !== botKey(bot));
  return hide ? [...rest, botKey(bot)] : rest;
}

export function withoutHidden<T extends Row>(rows: readonly T[], hidden: readonly string[]) {
  const quiet = new Set(hidden);
  const shown = rows.filter(
    (row) => row.status === "need" || isPinned(row.state.bot) || !quiet.has(botKey(row.state.bot)),
  );
  return { shown, hiddenCount: rows.length - shown.length };
}
