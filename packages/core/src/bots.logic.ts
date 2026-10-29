import type { AppState, Bot } from "./protocol.ts";

export const botName = (bot: Pick<Bot, "id" | "name">) => bot.name || bot.id;

export const nameOf = (state: AppState, botId: string) => {
  const bot = state.bots[botId]?.bot;
  return bot ? botName(bot) : botId;
};

export type BotStatus = "need" | "work" | "done";

const RANK: Record<BotStatus, number> = { need: 0, work: 1, done: 2 };

export function orderBots<T extends { status: BotStatus; statusAt: number }>(bots: readonly T[]): T[] {
  return [...bots].sort((a, b) => RANK[a.status] - RANK[b.status] || b.statusAt - a.statusAt);
}
