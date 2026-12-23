import { asksForTypedAnswer } from "./cards.logic.ts";
import type { CardDraft } from "./dynamicCard.logic.ts";
import type { CardState, ChatItemOf } from "./protocol.ts";

type FormState = { draft: CardDraft; step: number };
type Saved = FormState & { botId: string; postedSeq: number };
type Item = Pick<ChatItemOf<"card">, "id" | "botId" | "at">;

export function createPromptDrafts(cards: () => Record<string, CardState>) {
  const entries = new Map<string, Saved>();
  function current(item: Item) {
    const card = cards()[item.id];
    return card &&
      asksForTypedAnswer(card.card) &&
      card.status === "open" &&
      card.botId === item.botId &&
      (card.postedAt === undefined || card.postedAt === item.at)
      ? card
      : undefined;
  }
  return {
    read(item: Item): FormState {
      const saved = entries.get(item.id);
      if (saved && saved.botId === item.botId && saved.postedSeq === current(item)?.postedSeq)
        return { step: saved.step, draft: saved.draft };
      return { draft: {}, step: 0 };
    },
    save(item: Item, value: FormState) {
      const card = current(item);
      if (card) entries.set(item.id, { ...value, botId: item.botId, postedSeq: card.postedSeq });
    },
    reconcile() {
      const records = cards();
      for (const [id, saved] of entries) {
        const record = records[id];
        if (
          record?.status !== "open" ||
          record.botId !== saved.botId ||
          record.postedSeq !== saved.postedSeq ||
          !asksForTypedAnswer(record.card)
        )
          entries.delete(id);
      }
    },
    clear() {
      entries.clear();
    },
  };
}
