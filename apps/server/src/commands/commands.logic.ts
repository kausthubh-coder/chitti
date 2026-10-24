import { type AppState, BotColor, type Command, type EventBody } from "@chitti/core/protocol";
import { answerItem } from "../cards/cards.ts";

export class Rejected extends Error {}

export function decide(state: AppState, command: Command, now: number, newId: () => string): EventBody[] {
  const bot = (id: string) => {
    const s = state.bots[id];
    if (!s) throw new Rejected(`There's no bot named ${id}.`);
    return s;
  };
  switch (command.type) {
    case "bot.create": {
      if (state.bots[command.id]) throw new Rejected(`There's already a bot named ${command.id}.`);
      const count = Object.keys(state.bots).length;
      const colors = BotColor.options;
      const used = new Set(Object.values(state.bots).map((b) => b.bot.color));
      const color = colors.find((c) => !used.has(c)) ?? colors[count % colors.length]!;
      return [
        {
          type: "bot.created",
          bot: {
            id: command.id,
            color,
            blob: count % 3,
            about: command.about.trim(),
            task: "",
            apps: command.apps,
            prefers: null,
            createdAt: now,
          },
        },
      ];
    }
    case "bot.update":
      bot(command.botId);
      return [{ type: "bot.updated", botId: command.botId, patch: command.patch }];
    case "bot.delete":
      bot(command.botId);
      return [{ type: "bot.deleted", botId: command.botId }];
    case "chat.send":
      bot(command.botId);
      return [
        {
          type: "item.added",
          item: { kind: "user", id: newId(), botId: command.botId, at: now, text: command.text.trim() },
        },
      ];
    case "card.answer": {
      const item = bot(command.botId).items.find((i) => i.id === command.itemId);
      if (item?.kind !== "card") throw new Rejected("That card is gone.");
      if (item.answer) throw new Rejected("That card was already answered.");
      const echo = answerItem(item.card, command.answer, command.botId, newId(), now);
      return [
        { type: "card.answered", botId: command.botId, itemId: item.id, answer: command.answer },
        ...(echo ? [{ type: "item.added" as const, item: echo }] : []),
      ];
    }
    case "turn.stop":
      bot(command.botId);
      return [];
  }
}
