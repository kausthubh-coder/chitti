import { type AppState, type Bot, BotColor, type BotState } from "./protocol.ts";

export const botName = (bot: Pick<Bot, "id" | "name">) => bot.name || bot.id;

export const nameOf = (state: AppState, botId: string) => {
  const bot = state.bots[botId]?.bot;
  return bot ? botName(bot) : botId;
};

const JOB_LINE_MAX = 160;

export function jobLine(job: string): string {
  const line =
    job
      .split("\n")
      .map((text) => text.replace(/^[\s#>*-]+/, "").trim())
      .find(Boolean) ?? "";
  return line.length > JOB_LINE_MAX ? `${line.slice(0, JOB_LINE_MAX - 1).trimEnd()}…` : line;
}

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

export function firstReplyState(s: BotState) {
  const first = s.items[0];
  if (
    s.partial ||
    first?.kind !== "user" ||
    s.items.some((i) => i.kind === "bot" || i.kind === "card" || i.kind === "error")
  )
    return null;
  if (s.queue?.some((q) => q.itemId === first.id)) return "First request queued";
  if (s.turn && !s.turn.stopped) return "Working on your first request";
  return null;
}

export const MAX_PINS = 3;
export const PIN_LIMIT = `You can pin ${MAX_PINS} chats. Unpin one first.`;

export const isPinned = (bot: Pick<Bot, "pinnedAt">) => typeof bot.pinnedAt === "number";

export const pinnedBots = (state: AppState) =>
  Object.values(state.bots)
    .filter(({ bot }) => isPinned(bot))
    .sort((a, b) => a.bot.pinnedAt! - b.bot.pinnedAt!);

type ListRow = {
  id: string;
  statusAt: number;
  status?: BotStatus;
  card?: { id: string } | null;
  state: { bot: Pick<Bot, "pinnedAt"> };
};

export function chatList<T extends ListRow>(
  rows: readonly T[],
  { skipped = [], open = null }: { skipped?: readonly string[]; open?: string | null } = {},
) {
  const oldest = (a: T, b: T) => a.statusAt - b.statusAt;
  const asks = rows.filter((row) => row.status === "need").sort(oldest);
  const free = asks.filter((row) => row.card && row.id !== open && !skipped.includes(row.card.id));
  const parked = asks.filter((row) => !free.includes(row));
  const others = rows.filter((row) => row.status !== "need").sort((a, b) => b.statusAt - a.statusAt);
  const pinned = (list: readonly T[]) =>
    list.filter((row) => isPinned(row.state.bot)).sort((a, b) => a.state.bot.pinnedAt! - b.state.bot.pinnedAt!);
  const loose = (list: readonly T[]) => list.filter((row) => !isPinned(row.state.bot));
  const [spot = null, ...line] = free;
  return spot
    ? { spot, pins: [], rest: [...line, ...parked, ...pinned(others), ...loose(others)] }
    : { spot, pins: pinned(rows), rest: loose([...parked, ...others]) };
}

export function rowWords(row: { status: BotStatus }, failed: boolean, unread: boolean, pinned: boolean): string[] {
  return [
    row.status === "need"
      ? "Waiting for you"
      : row.status === "work"
        ? "Working"
        : failed
          ? "Something went wrong"
          : "",
    unread ? "Unread" : "",
    pinned ? "Pinned" : "",
  ].filter(Boolean);
}
