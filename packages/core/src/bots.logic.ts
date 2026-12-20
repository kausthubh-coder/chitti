import { type AppState, type Bot, BotColor } from "./protocol.ts";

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

export function newBotAppearance(state: AppState) {
  const bots = Object.values(state.bots);
  const used = new Set(bots.map(({ bot }) => bot.color));
  const colors = BotColor.options;
  return {
    color: colors.find((color) => !used.has(color)) ?? colors[bots.length % colors.length]!,
    blob: bots.length % 3,
  };
}

export function primaryBot(state: AppState) {
  return Object.values(state.bots).find(({ bot }) => bot.primary === true);
}

export function primaryTarget(state: AppState) {
  const current = primaryBot(state);
  return current ? { id: current.bot.id, seq: current.createdSeq ?? 0 } : null;
}
