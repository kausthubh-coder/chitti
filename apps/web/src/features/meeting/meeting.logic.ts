import { meetLink } from "@chitti/core/approval.logic";
import type { AppState, BotState } from "@chitti/core/protocol";

export function liveMeetingCode(s: BotState, cards: AppState["cards"]) {
  const active = s.meeting;
  if (active?.status !== "live" || !active.approvalId) return null;
  const entry = cards[active.approvalId];
  if (
    !entry ||
    entry.botId !== s.bot.id ||
    entry.status !== "answered" ||
    entry.close?.answer?.type !== "approve" ||
    entry.closedAt === null
  )
    return null;
  const { card } = entry;
  if (card.type !== "approval" || card.action !== "submit" || !card.answerOnCard) return null;
  const rooms = card.rows.filter(([label]) => label === "Meeting");
  return rooms.length === 1 ? (meetLink(rooms[0]![1])?.code ?? null) : null;
}
