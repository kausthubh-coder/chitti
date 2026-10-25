import { isTalk, myReaction, quoteOf } from "@chitti/core/chat.logic";
import { type AppState, BotColor, type Command, DESKTOP, type EventBody, HUMAN, TEAM } from "@chitti/core/protocol";
import { answerItem } from "../cards/cards.ts";
import { nextEpoch } from "../leases/leases.logic.ts";
import { isDuplicate } from "../memory/memory.logic.ts";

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
            skills: command.skills ?? [],
            createdAt: now,
            ...(command.template ? { template: command.template } : {}),
            ...(command.memoryFrom?.length ? { memoryFrom: command.memoryFrom } : {}),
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
    case "chat.send": {
      const s = bot(command.botId);
      const original = command.replyTo ? s.items.find((i) => i.id === command.replyTo) : undefined;
      if (command.replyTo && !isTalk(original)) throw new Rejected("That message is gone.");
      return [
        {
          type: "item.added",
          item: {
            kind: "user",
            id: newId(),
            botId: command.botId,
            at: now,
            text: command.text.trim(),
            ...(isTalk(original) ? { replyTo: quoteOf(original) } : {}),
          },
        },
      ];
    }
    case "chat.react": {
      const item = bot(command.botId).items.find((i) => i.id === command.itemId);
      if (!isTalk(item)) throw new Rejected("That message is gone.");
      if ((myReaction(item) ?? null) === command.emoji) return [];
      return [{ type: "reaction.set", botId: command.botId, itemId: item.id, by: HUMAN, emoji: command.emoji }];
    }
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
    case "fact.add":
      if (command.scope !== TEAM) bot(command.scope);
      return [
        {
          type: "fact.added",
          fact: {
            id: newId(),
            scope: command.scope,
            text: command.text.trim(),
            source: "you said it",
            at: now,
            pinned: false,
          },
        },
      ];
    case "fact.import": {
      const seen = new Set<string>();
      const events: EventBody[] = [];
      for (const fact of command.facts) {
        if (fact.scope !== TEAM) bot(fact.scope);
        const key = `${fact.scope}\u0000${fact.text.trim().toLowerCase()}`;
        if (seen.has(key) || isDuplicate(state, fact.scope, fact.text)) continue;
        seen.add(key);
        events.push({ type: "fact.added", fact: { ...fact, id: newId(), text: fact.text.trim() } });
      }
      return events;
    }
    case "fact.update":
      if (!state.facts[command.factId]) throw new Rejected("That fact is gone.");
      return [{ type: "fact.updated", factId: command.factId, patch: command.patch }];
    case "fact.remove":
      if (!state.facts[command.factId]) throw new Rejected("That fact is gone.");
      return [{ type: "fact.removed", factId: command.factId }];
    case "tidy.resolve": {
      const proposal = state.tidy[command.proposalId];
      if (!proposal) throw new Rejected("That suggestion is gone.");
      const resolved: EventBody = { type: "tidy.resolved", proposalId: proposal.id, accepted: command.accept };
      if (!command.accept) return [resolved];
      const live = proposal.factIds.filter((id) => state.facts[id]);
      const first = state.facts[live[0] ?? ""];
      if (!first) return [resolved];
      if (proposal.kind === "forget")
        return [resolved, ...live.map((factId): EventBody => ({ type: "fact.removed", factId }))];
      return [
        resolved,
        ...live.slice(1).map((factId): EventBody => ({ type: "fact.removed", factId })),
        { type: "fact.updated", factId: first.id, patch: { text: proposal.text ?? first.text } },
      ];
    }
    case "routine.add":
      bot(command.botId);
      return [
        {
          type: "routine.added",
          routine: {
            id: newId(),
            botId: command.botId,
            title: command.title.trim(),
            prompt: command.prompt.trim(),
            schedule: command.schedule,
            enabled: true,
            createdAt: now,
            lastRunAt: null,
          },
        },
      ];
    case "routine.update":
      if (!state.routines[command.routineId]) throw new Rejected("That routine is gone.");
      return [{ type: "routine.updated", routineId: command.routineId, patch: command.patch }];
    case "routine.remove":
      if (!state.routines[command.routineId]) throw new Rejected("That routine is gone.");
      return [{ type: "routine.removed", routineId: command.routineId }];
    case "device.register":
      return [{ type: "device.registered", device: { ...command.device, at: now } }];
    case "rule.set":
      return [{ type: "rule.set", app: command.app, group: command.group, action: command.action }];
    case "screen.take": {
      const held = state.leases[DESKTOP];
      if (held?.holder === HUMAN) return [];
      return [{ type: "lease.changed", resource: DESKTOP, holder: HUMAN, epoch: nextEpoch(state.leases, DESKTOP) }];
    }
    case "screen.give": {
      const held = state.leases[DESKTOP];
      if (held?.holder !== HUMAN) throw new Rejected("You don't have the Mac.");
      return [{ type: "lease.changed", resource: DESKTOP, holder: null, epoch: held.epoch }];
    }
    case "routine.run":
      if (!state.routines[command.routineId]) throw new Rejected("That routine is gone.");
      return [{ type: "routine.ran", routineId: command.routineId }];
  }
}
