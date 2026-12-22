import { isTalk, talkText } from "./chat.logic.ts";
import { plainMarkdown } from "./markdown.logic.ts";
import type { AppState, MessageMatch } from "./protocol.ts";

const LEAD = 24;
const TAIL = 120;
export const SEARCH_LIMIT = 40;

export function searchMessages(state: AppState, query: string, limit = SEARCH_LIMIT): MessageMatch[] {
  const needle = query.trim().replace(/\s+/g, " ");
  if (needle.length < 2) return [];
  const pattern = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
  return Object.values(state.bots)
    .flatMap(({ bot, items }) =>
      items.flatMap((item): MessageMatch[] => {
        if (!isTalk(item) || item.spoken) return [];
        const text = (item.kind === "bot" ? plainMarkdown(item.text) : talkText(item)).replace(/\s+/g, " ").trim();
        const found = pattern.exec(text);
        if (!found) return [];
        const from = Math.max(0, found.index - LEAD);
        const start = from ? text.indexOf(" ", from) + 1 : 0;
        const lead = start > 0 && start <= found.index ? start : from;
        const end = found.index + found[0].length;
        return [
          {
            botId: bot.id,
            itemId: item.id,
            at: item.at,
            mine: item.kind === "user",
            before: `${lead ? "…" : ""}${text.slice(lead, found.index)}`,
            hit: found[0],
            after: text.slice(end, end + TAIL),
          },
        ];
      }),
    )
    .sort((a, b) => b.at - a.at)
    .slice(0, limit);
}
