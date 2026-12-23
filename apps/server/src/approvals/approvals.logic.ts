import type { ApprovalCard, CardState } from "@chitti/core/protocol";

export type ApprovalAction = Exclude<ApprovalCard["action"], "merge">;

export function siteOf(raw: string): string | null {
  const value = raw.trim();
  const url = URL.parse(value);
  if (url && (url.protocol === "https:" || url.protocol === "http:"))
    return url.username || url.password ? null : url.origin;
  return /^[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(value) ? value : null;
}

export const YES_LASTS_MS = 24 * 60 * 60_000;

export function yesFor(cards: readonly CardState[], botId: string, page: string, now: number): CardState | null {
  const last = cards.findLast(
    (item) =>
      item.botId === botId && item.card.type === "approval" && item.card.action === "submit" && item.card.page === page,
  );
  return last?.close?.answer?.type === "approve" && now - (last.closedAt ?? 0) < YES_LASTS_MS ? last : null;
}

export function sameSubmission(card: ApprovalCard, { card: before, close }: CardState): boolean {
  if (before.type !== "approval" || card.action !== "submit" || card.payment || card.about || card.booking)
    return false;
  const his = close?.answer?.type === "approve" ? (close.answer.written ?? []) : [];
  const key = (label: string, value: string) => JSON.stringify([label, value]);
  const rows = new Set(before.rows.map(([label, value]) => key(label, value)));
  const written = new Set(before.written?.map(({ question, text }) => key(question, text)));
  return (
    card.rows.every(([label, value]) => rows.has(key(label, value))) &&
    (card.written ?? []).every(({ question, text }) => written.has(key(question, text)) || his.includes(text)) &&
    (!card.preview || card.preview === before.preview) &&
    (!card.file || (card.file.name === before.file?.name && card.file.size === before.file.size))
  );
}
