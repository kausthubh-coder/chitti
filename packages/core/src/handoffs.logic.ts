import type { AppState, Bot, Command, Handoff } from "./protocol.ts";

export function acceptsHandoffs(receiver: Bot, sender: string): boolean {
  return receiver.id !== sender && (receiver.handoffFrom == null || receiver.handoffFrom.includes(sender));
}

export function inboxGuard(state: AppState, receiver: string, selected: string[] | null) {
  const bot = state.bots[receiver];
  const before = bot?.bot.handoffFrom ?? null;
  const ids = [...new Set([...(before ?? []), ...(selected ?? [])])].sort();
  return {
    receiverSeq: bot?.createdSeq ?? 0,
    before,
    senders: ids.map((id) => ({ id, seq: state.bots[id]?.createdSeq ?? 0 })),
  };
}

export function inboxCommand(state: AppState, botId: string, selected: string[] | null): Command {
  return {
    type: "bot.update",
    botId,
    patch: { handoffFrom: selected },
    inboxGuard: inboxGuard(state, botId, selected),
  };
}

export function sameBotPair(state: AppState, record: Handoff) {
  const a = state.bots[record.from];
  const b = state.bots[record.to];
  return !record.thread && !!a && !!b && record.fromSeq === a.createdSeq && record.toSeq === b.createdSeq;
}

export function pendingHandoff(record: Handoff): boolean {
  return !record.messageOnly && record.answer === null && record.closed === null;
}

export function exchangeWith(state: AppState, selected: Handoff) {
  if (!sameBotPair(state, selected)) return [selected];
  return Object.values(state.handoffs)
    .filter(
      (h) =>
        sameBotPair(state, h) &&
        ((h.from === selected.from && h.to === selected.to) || (h.to === selected.from && h.from === selected.to)),
    )
    .sort((a, b) => a.askedAt - b.askedAt);
}
