import { approvalSummary } from "./approval.logic.ts";
import type { ApprovalCard, ApprovalRecord, CardState } from "./protocol.ts";

export function groupTitle(cards: readonly Pick<CardState, "card">[], botName: string): string {
  const first = cards[0]?.card;
  const n = cards.length;
  if (first?.type === "approval" && first.about?.kind === "email") return `${botName} wants to send ${n} emails`;
  if (first?.type === "approval" && first.action === "send") return `${botName} wants to send ${n} things`;
  return `${botName} wants your OK for ${n} things`;
}

export function approvalCovers(card: ApprovalCard): string {
  const summary = approvalSummary(card);
  if (summary) return summary;
  const rows = card.rows.map(([label, value]) => `${label}: ${value}`);
  if (rows.length) return rows.join(" · ");
  const firstLine = card.preview?.split("\n").find((line) => line.trim());
  return firstLine?.trim() ?? "";
}

export function historyResult(record: ApprovalRecord): string {
  if (record.via === "chitti" && record.result === "approved") return "Allowed by a saved approval";
  const verb = record.result === "approved" ? "Approved" : "Denied";
  const together = record.together && record.together > 1 ? ` with ${record.together - 1} more` : "";
  const where =
    record.via === "notification"
      ? " from a notification"
      : record.via === "call"
        ? " on a call"
        : record.via === "chitti"
          ? " by Chitti"
          : "";
  return `${verb}${together}${where}`;
}

export function historyDays(records: readonly ApprovalRecord[]): { day: string; records: ApprovalRecord[] }[] {
  const days: { day: string; records: ApprovalRecord[] }[] = [];
  for (const record of records) {
    const day = new Date(record.decidedAt).toDateString();
    const last = days.at(-1);
    if (last?.day === day) last.records.push(record);
    else days.push({ day, records: [record] });
  }
  return days;
}
