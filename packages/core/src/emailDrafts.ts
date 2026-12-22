import { type EmailText, emailAbout, sameEmail } from "./emailEdit.logic.ts";
import type { CardState } from "./protocol.ts";

export function createEmailDrafts(cards: () => Record<string, CardState>) {
  const texts = new Map<string, EmailText>();
  return {
    read: (id: string): EmailText | null => texts.get(id) ?? null,
    save(id: string, text: EmailText | null) {
      if (text && cards()[id]?.status === "open") texts.set(id, text);
      else texts.delete(id);
    },
    reconcile() {
      const records = cards();
      for (const [id, text] of texts) {
        const card = records[id];
        if (card?.status === "open") continue;
        texts.delete(id);
        const copy = records[card?.close?.supersededBy ?? ""];
        const [was, is] = [card, copy].map((each) => each && emailAbout(each.card)?.email);
        if (copy?.status === "open" && was && is && sameEmail(was, is)) texts.set(copy.id, text);
      }
    },
    clear: () => texts.clear(),
  };
}
