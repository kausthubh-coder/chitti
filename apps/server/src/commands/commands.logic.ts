import { botName } from "@chitti/core/bots.logic";
import { isTalk, myReaction, quoteOf } from "@chitti/core/chat.logic";
import {
  type AppState,
  BotColor,
  browserResource,
  type Command,
  DESKTOP,
  type EventBody,
  HUMAN,
  TEAM,
} from "@chitti/core/protocol";
import { answerItem } from "../cards/cards.ts";
import { nextEpoch } from "../leases/leases.logic.ts";
import { isDuplicate, sensitiveFact } from "../memory/memory.logic.ts";
import { pagePath } from "../pages/pages.logic.ts";

export class Rejected extends Error {}

export function decide(state: AppState, command: Command, now: number, newId: () => string): EventBody[] {
  const bot = (id: string) => {
    const s = state.bots[id];
    if (!s) throw new Rejected(`There's no bot named ${id}.`);
    return s;
  };
  switch (command.type) {
    case "bot.create": {
      if (command.id === TEAM) throw new Rejected("That name is reserved for Everyone memory.");
      if (state.bots[command.id]) throw new Rejected(`There's already a bot named ${command.id}.`);
      for (const source of command.memoryFrom ?? []) bot(source);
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
    case "bot.update": {
      bot(command.botId);
      const name = command.patch.name?.trim();
      if (name === undefined) return [{ type: "bot.updated", botId: command.botId, patch: command.patch }];
      const others = Object.values(state.bots)
        .map((s) => s.bot)
        .filter((b) => b.id !== command.botId);
      const sameName = others.find((b) => botName(b).toLowerCase() === name.toLowerCase());
      if (name && sameName) throw new Rejected(`There's already a bot named ${botName(sameName)}.`);
      const sameId = others.find((b) => b.id === name.toLowerCase());
      if (sameId) throw new Rejected(`There's already a bot named ${sameId.id}.`);
      return [{ type: "bot.updated", botId: command.botId, patch: { ...command.patch, name } }];
    }
    case "bot.delete":
      bot(command.botId);
      return [{ type: "bot.deleted", botId: command.botId }];
    case "chat.send": {
      const s = bot(command.botId);
      const original = command.replyTo ? s.items.find((i) => i.id === command.replyTo) : undefined;
      if (command.replyTo && !isTalk(original)) throw new Rejected("That message is gone.");
      const attachments = command.attachments ?? [];
      if (!command.text.trim() && !attachments.length) throw new Rejected("Write something or attach a file.");
      if (attachments.some((a) => pagePath(a.path) !== a.path))
        throw new Rejected(`That attachment isn't in ${command.botId}'s folder.`);
      return [
        {
          type: "item.added",
          item: {
            kind: "user",
            id: newId(),
            botId: command.botId,
            at: now,
            text: command.text.trim(),
            ...(attachments.length ? { attachments } : {}),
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
      const c = item.card;
      const a = command.answer;
      const valid =
        c.type === "login" || c.type === "login-code"
          ? a.type === "secret" || a.type === "dismissed" || a.type === "handled"
          : c.type === "login-permission"
            ? a.type === "login-permission" || a.type === "dismissed"
            : c.type === "phone-access"
              ? a.type === "access" || a.type === "dismissed"
              : a.type !== "secret" && a.type !== "login-permission" && a.type !== "access";
      if (!valid) throw new Rejected("That answer does not belong to this card.");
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
      if (sensitiveFact(command.text)) throw new Rejected("Facts cannot hold codes, passwords or card numbers.");
      if (!command.text.trim()) throw new Rejected("Write a fact first.");
      if (isDuplicate(state, command.scope, command.text))
        throw new Rejected("Already remembered in this memory or Everyone.");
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
      const imported = { ...state, facts: { ...state.facts } };
      const events: EventBody[] = [];
      for (const fact of command.facts) {
        if (fact.scope !== TEAM) bot(fact.scope);
        if (sensitiveFact(fact.text) || !fact.text.trim())
          throw new Rejected("Facts cannot be empty or hold codes, passwords or card numbers.");
        if (isDuplicate(imported, fact.scope, fact.text)) continue;
        const saved = { ...fact, id: newId(), text: fact.text.trim() };
        imported.facts[saved.id] = saved;
        events.push({ type: "fact.added", fact: saved });
      }
      return events;
    }
    case "fact.update": {
      const fact = state.facts[command.factId];
      if (!fact) throw new Rejected("That fact is gone.");
      const scope = command.patch.scope ?? fact.scope;
      const text = (command.patch.text ?? fact.text).trim();
      const moved = scope !== fact.scope;
      const rewritten = text !== fact.text;
      const patch = {
        ...command.patch,
        ...(command.patch.text !== undefined ? { text } : {}),
        ...(rewritten ? { source: command.patch.source ?? "you edited it", at: now } : {}),
      };
      if (!moved && !rewritten) {
        const { pinned, until } = command.patch;
        const quiet = {
          ...(pinned !== undefined && pinned !== fact.pinned ? { pinned } : {}),
          ...(until !== undefined && until !== (fact.until ?? null) ? { until } : {}),
        };
        if (!Object.keys(quiet).length) return [];
        return [
          ...("until" in quiet ? staleTidy(state, fact.id) : []),
          { type: "fact.updated", factId: fact.id, patch: quiet },
        ];
      }
      if (scope !== TEAM) bot(scope);
      if (!text || sensitiveFact(text))
        throw new Rejected("Facts cannot be empty or hold codes, passwords or card numbers.");
      if (isDuplicate(state, scope, text, fact.id))
        throw new Rejected("Already remembered in this memory or Everyone.");
      return [...staleTidy(state, fact.id), { type: "fact.updated", factId: fact.id, patch }];
    }
    case "fact.remove":
      if (!state.facts[command.factId]) throw new Rejected("That fact is gone.");
      return [...staleTidy(state, command.factId), { type: "fact.removed", factId: command.factId }];
    case "tidy.resolve": {
      const proposal = state.tidy[command.proposalId];
      if (!proposal) throw new Rejected("That suggestion is gone.");
      const resolved: EventBody = { type: "tidy.resolved", proposalId: proposal.id, accepted: command.accept };
      if (!command.accept) return [resolved];
      if (proposal.kind === "add") {
        const scope = proposal.scope ?? "";
        const text = proposal.text ?? "";
        if (!text || (scope !== TEAM && !state.bots[scope]) || sensitiveFact(text) || isDuplicate(state, scope, text))
          return [{ ...resolved, accepted: false }];
        const until = proposal.until == null ? {} : { until: proposal.until };
        return [
          resolved,
          {
            type: "fact.added",
            fact: { id: newId(), scope, text, source: "learned from chat", at: now, pinned: false, ...until },
          },
        ];
      }
      const live = proposal.factIds.filter((id) => state.facts[id]);
      const first = state.facts[live[0] ?? ""];
      if (
        !first ||
        live.length !== proposal.factIds.length ||
        new Set(live.map((id) => state.facts[id]!.scope)).size !== 1
      )
        return [{ ...resolved, accepted: false }];
      const remaining = {
        ...state,
        facts: Object.fromEntries(Object.entries(state.facts).filter(([id]) => !live.includes(id))),
      };
      if (proposal.text && (sensitiveFact(proposal.text) || isDuplicate(remaining, first.scope, proposal.text)))
        return [{ ...resolved, accepted: false }];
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
    case "plugin.set":
      return [{ type: "plugin.set", plugin: command.plugin, on: command.on }];
    case "rule.set":
      return [
        {
          type: "rule.set",
          app: command.app,
          group: command.group,
          action: command.action,
          ...(command.botId ? { botId: command.botId } : {}),
        },
      ];
    case "screen.take": {
      if (command.botId) bot(command.botId);
      const screen = command.screen ?? "desktop";
      const resource = screen === "tab" && command.botId ? browserResource(command.botId) : DESKTOP;
      const held = state.leases[resource];
      if (held?.holder === HUMAN) throw new Rejected("You already have this screen open.");
      return [{ type: "lease.changed", resource, holder: HUMAN, epoch: nextEpoch(state.leases, resource) }];
    }
    case "screen.give": {
      const resource = command.botId ? browserResource(command.botId) : DESKTOP;
      const held = state.leases[resource];
      if (held?.holder !== HUMAN) throw new Rejected("You don't have this screen.");
      return [{ type: "lease.changed", resource, holder: null, epoch: held.epoch }];
    }
    case "routine.run":
      if (!state.routines[command.routineId]) throw new Rejected("That routine is gone.");
      return [{ type: "routine.ran", routineId: command.routineId }];
    case "call.end":
    case "call.decline": {
      const s = bot(command.botId);
      const call = s.items.find((i) => i.id === command.callId);
      if (call?.kind !== "call") throw new Rejected("That call is gone.");
      if (command.type === "call.decline" && call.status !== "ringing") return [];
      if (call.status !== "ringing" && call.status !== "live") return [];
      return [
        {
          type: "call.ended",
          botId: command.botId,
          callId: command.callId,
          status:
            command.type === "call.decline" || (call.status === "ringing" && call.from === "bot")
              ? "declined"
              : "ended",
        },
      ];
    }
  }
}

function staleTidy(state: AppState, factId: string): EventBody[] {
  return Object.values(state.tidy)
    .filter((p) => p.factIds.includes(factId))
    .map((p) => ({ type: "tidy.resolved", proposalId: p.id, accepted: false }));
}
