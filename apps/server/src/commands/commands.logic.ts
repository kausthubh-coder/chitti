import { groupAnswerTargets, mayAnswerGroupFrom } from "@chitti/core/approvalGroup.logic";
import { memoryGuard } from "@chitti/core/botAccess.logic";
import { botName, newBotAppearance, primaryTarget } from "@chitti/core/bots.logic";
import { asksForTypedAnswer } from "@chitti/core/cards.logic";
import { isTalk, myReaction, needsHim, quoteOf, quoteSelection } from "@chitti/core/chat.logic";
import { sameRegistration } from "@chitti/core/devices.logic";
import { answerProblem, hasFields, typedAnswers } from "@chitti/core/dynamicCard.logic";
import { inboxGuard, pendingHandoff } from "@chitti/core/handoffs.logic";
import { botMayUsePlugin } from "@chitti/core/plugins.logic";
import {
  type AppState,
  browserResource,
  type Command,
  DESKTOP,
  type EventBody,
  HUMAN,
  TEAM,
  type Trigger,
} from "@chitti/core/protocol";
import { formsAlwaysOffered, grantScripts, screenAccessOf } from "@chitti/core/screenAccess.logic";
import { isWatch, watchNeeds } from "@chitti/core/signals.logic";
import { scrubSpeech } from "../calls/calls.logic.ts";
import { answerItem } from "../cards/answers.logic.ts";
import { bindingOf, EXPIRED } from "../cards/execution.ts";
import { decideClose, decideCloses } from "../cards/ledger.ts";
import { tagOf } from "../chat/chat.logic.ts";
import { nextEpoch, pausedByTakeOver } from "../leases/leases.logic.ts";
import { planDraftCommit, planLegacyImport, undoImport } from "../memory/import.logic.ts";
import { isDuplicate, sensitiveFact } from "../memory/memory.logic.ts";
import { pagePath } from "../pages/pages.logic.ts";

export class Rejected extends Error {}

function endScreenReviews(
  state: AppState,
  botId: string | null,
  now: number,
  applies: (surface: "tab" | "desktop") => boolean,
): EventBody[] {
  const ids = new Map<string, string[]>();
  for (const item of Object.values(state.cards)) {
    if (
      (botId && botId !== item.botId) ||
      item.reviewEnded ||
      item.close?.answer?.type !== "approve" ||
      item.card.type !== "approval" ||
      !item.card.screenAction ||
      !item.card.execution ||
      item.card.execution.expiresAt <= now ||
      !applies(item.card.screenAction.kind)
    )
      continue;
    const current = ids.get(item.botId) ?? [];
    current.push(item.id);
    ids.set(item.botId, current);
  }
  return Array.from(ids, ([botId, itemIds]) => ({ type: "screen.reviewEnded", botId, itemIds }));
}

function oneCto(state: AppState, botId: string, apps: readonly string[]) {
  if (!botMayUsePlugin(apps, "cto")) return;
  const other = Object.values(state.bots).find((s) => s.bot.id !== botId && botMayUsePlugin(s.bot.apps, "cto"));
  if (other) throw new Rejected(`${botName(other.bot)} is already the CTO. Take CTO off it first.`);
}

export function watchRefusal(apps: readonly string[], trigger: Trigger): string | null {
  const needs = watchNeeds(apps, trigger);
  return needs ? `This bot can't use ${needs} yet, so it can't watch it. Give it access first.` : null;
}

export function decide(
  state: AppState,
  command: Command,
  now: number,
  newId: () => string,
  commandId = newId(),
): EventBody[] {
  const bot = (id: string) => {
    const s = state.bots[id];
    if (!Object.hasOwn(state.bots, id) || !s) throw new Rejected(`There's no bot named ${id}.`);
    return s;
  };
  const checkSources = (botId: string, sources: string[]) => {
    if (sources.includes(botId)) throw new Rejected("A bot already reads its own facts.");
    if (new Set(sources).size !== sources.length) throw new Rejected("Choose each memory source only once.");
    for (const source of sources) bot(source);
  };
  switch (command.type) {
    case "assist.context":
      return [];
    case "bot.primary": {
      const current = primaryTarget(state);
      const next = bot(command.botId);
      if (
        (next.createdSeq ?? 0) !== command.createdSeq ||
        current?.id !== command.previous?.id ||
        current?.seq !== command.previous?.seq
      )
        throw new Rejected("Your bot list changed. Check the primary bot again.");
      if (current?.id === command.botId) return [];
      const changes: EventBody[] = [];
      if (current) changes.push({ type: "bot.updated", botId: current.id, patch: { primary: false } });
      changes.push({ type: "bot.updated", botId: command.botId, patch: { primary: true } });
      return changes;
    }
    case "bot.create": {
      if (command.id === TEAM) throw new Rejected("That name is reserved for Everyone memory.");
      oneCto(state, command.id, command.apps);
      if (state.bots[command.id]) throw new Rejected(`There's already a bot named ${command.id}.`);
      checkSources(command.id, command.memoryFrom ?? []);
      const senders = command.handoffFrom ?? [];
      if (new Set(senders).size !== senders.length || senders.includes(command.id))
        throw new Rejected("Choose each other bot only once.");
      for (const sender of senders) bot(sender);
      if (command.peerGuard || senders.length) {
        const ids = [...new Set([...(command.memoryFrom ?? []), ...senders])].sort();
        const expected = ids.map((id) => ({ id, seq: bot(id).createdSeq ?? 0 }));
        if (JSON.stringify(command.peerGuard) !== JSON.stringify(expected))
          throw new Rejected("Your bots changed. Review the memory sources and senders again.");
      }
      if (command.primary && primaryTarget(state))
        throw new Rejected("A primary bot was already chosen. Review the bot list first.");
      const name = command.name?.trim();
      const reserved = new Set([
        TEAM,
        "constructor",
        ...Object.values(state.bots).flatMap(({ bot }) => [bot.id, botName(bot).toLowerCase()]),
      ]);
      if (reserved.has(command.id) || (name && reserved.has(name.toLowerCase())))
        throw new Rejected("Choose a different bot name.");
      const appearance = newBotAppearance(state);
      const events: EventBody[] = [
        {
          type: "bot.created",
          bot: {
            id: command.id,
            color: command.color ?? appearance.color,
            blob: command.blob ?? appearance.blob,
            ...(name && name !== command.id ? { name } : {}),
            ...(command.primary ? { primary: true } : {}),
            about: command.about.trim(),
            task: "",
            apps: command.apps,
            ...(command.screenAccess ? { screenAccess: command.screenAccess } : {}),
            skills: command.skills ?? [],
            createdAt: now,
            ...(command.template ? { template: command.template } : {}),
            ...(command.memoryFrom?.length ? { memoryFrom: command.memoryFrom } : {}),
            ...(command.handoffFrom !== undefined ? { handoffFrom: command.handoffFrom } : {}),
          },
        },
      ];
      if (command.firstRequest) {
        const itemId = newId();
        const botId = command.id;
        const text = command.firstRequest;
        events.push(
          { type: "item.added", item: { kind: "user", id: itemId, botId, at: now, text } },
          { type: "queue.changed", botId, queue: [{ itemId, text: `${tagOf(itemId)} ${text}`, images: [] }] },
        );
      }
      return events;
    }
    case "skill.rename": {
      const target = bot(command.botId).bot;
      const { name, createdAt, title, expected } = command;
      if (target.createdAt !== createdAt || !target.skills.includes(name))
        throw new Rejected("Reopen this bot’s skills and try again.");
      const titles = target.skillTitles ?? [];
      const current = titles.find((v) => v.name === name)?.title ?? null;
      if (current !== expected)
        throw new Rejected("This skill was renamed elsewhere. Open Rename again to see its current name.");
      const skillTitles = titles.filter((v) => v.name !== name);
      if (title) skillTitles.push({ name, title });
      return [{ type: "bot.updated", botId: target.id, patch: { skillTitles } }];
    }
    case "bot.update": {
      const target = bot(command.botId).bot;
      if (command.skillGuard) {
        const { name, createdAt, revision } = command.skillGuard;
        if (createdAt !== target.createdAt || !command.patch.skills || Object.keys(command.patch).length !== 1)
          throw new Rejected("Reopen the bot’s skills and try again.");
        const adding = command.patch.skills.includes(name);
        if (adding && !revision) throw new Rejected("Review the skill files before adding it.");
        const skills = adding ? [...new Set([...target.skills, name])] : target.skills.filter((n) => n !== name);
        return [{ type: "bot.updated", botId: target.id, patch: { skills } }];
      }
      if (command.patch.handoffFrom !== undefined) {
        const allowed = command.patch.handoffFrom;
        if (allowed?.includes(command.botId)) throw new Rejected("Select other bots only.");
        if (allowed && new Set(allowed).size !== allowed.length) throw new Rejected("Choose each sender once.");
        for (const sender of allowed ?? []) bot(sender);
        if (
          !command.inboxGuard ||
          JSON.stringify(command.inboxGuard) !== JSON.stringify(inboxGuard(state, command.botId, allowed))
        )
          throw new Rejected("Your bot list or inbox changed. Review the senders again.");
      }
      if (command.patch.memoryFrom) {
        checkSources(command.botId, command.patch.memoryFrom);
        if (
          command.memoryGuard &&
          JSON.stringify(command.memoryGuard) !==
            JSON.stringify(memoryGuard(state, command.botId, command.patch.memoryFrom))
        )
          throw new Rejected("The bots or memory sources changed. Review the sources and try again.");
      }
      if (command.patch.apps) oneCto(state, command.botId, command.patch.apps);
      const name = command.patch.name?.trim();
      const access = command.patch.screenAccess;
      const ended = access
        ? endScreenReviews(state, command.botId, now, (surface) => (surface === "tab" ? !access.browser : !access.mac))
        : [];
      if (name === undefined) return [...ended, { type: "bot.updated", botId: command.botId, patch: command.patch }];
      const others = Object.values(state.bots)
        .map((s) => s.bot)
        .filter((b) => b.id !== command.botId);
      const sameName = others.find((b) => botName(b).toLowerCase() === name.toLowerCase());
      if (name && sameName) throw new Rejected(`There's already a bot named ${botName(sameName)}.`);
      const sameId = others.find((b) => b.id === name.toLowerCase());
      if (sameId) throw new Rejected(`There's already a bot named ${sameId.id}.`);
      return [...ended, { type: "bot.updated", botId: command.botId, patch: { ...command.patch, name } }];
    }
    case "bot.delete": {
      bot(command.botId);
      const resource = browserResource(command.botId);
      const holder = state.leases[resource];
      const active = state.takeOvers[resource];
      const release: EventBody[] = [];
      if (active)
        release.push({ type: "takeover.ended", resource, how: "stopped", heldMs: Math.max(0, now - active.since) });
      if (holder) release.push({ type: "lease.changed", resource, holder: null, epoch: holder.epoch });
      return [
        ...release,
        ...Object.values(state.routines).flatMap((routine): EventBody[] =>
          routine.botId === command.botId && routine.webhook?.github
            ? [{ type: "routine.removed", routineId: routine.id, github: routine.webhook.github }]
            : [],
        ),
        ...Object.values(state.handoffs).flatMap((h): EventBody[] =>
          (h.from === command.botId || h.to === command.botId) && pendingHandoff(h)
            ? [{ type: "handoff.closed", handoffId: h.id, reason: "removed" }]
            : [],
        ),
        { type: "bot.deleted", botId: command.botId },
      ];
    }
    case "chat.send": {
      const s = bot(command.botId);
      const original = command.replyTo ? s.items.find((i) => i.id === command.replyTo) : undefined;
      if (command.replyTo && !isTalk(original)) throw new Rejected("That message is gone.");
      const quote = isTalk(original)
        ? command.quoteText === undefined
          ? quoteOf(original)
          : quoteSelection(original, command.quoteText)
        : null;
      if (command.quoteText !== undefined && !quote)
        throw new Rejected("Select those words in the original message again.");
      const attachments = command.attachments ?? [];
      if (!command.text.trim() && !attachments.length) throw new Rejected("Write something or attach a file.");
      if (attachments.some((a) => pagePath(a.path) !== a.path))
        throw new Rejected(`That attachment isn't in ${command.botId}'s folder.`);
      const questions = Object.values(state.cards).filter(
        (card) =>
          card.botId === command.botId &&
          card.status === "open" &&
          card.waiter.kind === "message" &&
          asksForTypedAnswer(card.card),
      );
      return [
        {
          type: "item.added",
          item: {
            kind: "user",
            id: newId(),
            botId: command.botId,
            at: now,
            text: s.call?.status === "live" ? scrubSpeech(command.text.trim()) : command.text.trim(),
            ...(questions.length || (isTalk(original) && original.privateToChat)
              ? { privateToChat: true as const }
              : {}),
            ...(attachments.length ? { attachments } : {}),
            ...(quote ? { replyTo: quote } : {}),
          },
        },
        ...endScreenReviews(state, command.botId, now, () => true),
        ...decideCloses(
          state,
          questions.length === 1 ? questions : [],
          () => ({ status: "answered", why: "typed", by: "you", via: "web" }),
          commandId,
          now,
        ),
      ];
    }
    case "chat.react": {
      const item = bot(command.botId).items.find((i) => i.id === command.itemId);
      if (!isTalk(item)) throw new Rejected("That message is gone.");
      if ((myReaction(item) ?? null) === command.emoji) return [];
      return [{ type: "reaction.set", botId: command.botId, itemId: item.id, by: HUMAN, emoji: command.emoji }];
    }
    case "card.answer": {
      const s = bot(command.botId);
      const card = state.cards[command.itemId];
      if (!card || card.botId !== command.botId) {
        if (s.items.some((item) => item.id === command.itemId && item.kind === "card"))
          throw new Rejected("That answer does not belong to this card.");
        throw new Rejected("That card is gone.");
      }
      if (card.status !== "open") {
        if (
          card.card.type === "approval" &&
          card.card.execution &&
          (command.answer.type === "approve" || command.answer.type === "decline") &&
          card.close?.answer?.type === command.answer.type
        )
          return [];
        throw new Rejected("That card was already answered.");
      }
      const c = card.card;
      if (
        (command.via === "call" || command.via === "notification") &&
        (card.waiter.kind === "routine-webhook" || (c.type === "approval" && c.answerOnCard))
      )
        throw new Rejected("Answer this approval on the card.");
      const a = command.answer;
      if (card.heldBy || (a.type === "handled" && (a.how === "took-over" || a.outcome)))
        throw new Rejected("Use Give back on the screen you took over.");
      if (
        (a.type === "approve" ||
          (a.type === "login-permission" && a.decision !== "no") ||
          (a.type === "access" && a.decision !== "no")) &&
        (bindingOf(c)?.expiresAt ?? Infinity) <= now
      )
        throw new Rejected(EXPIRED);
      if (
        c.type === "approval" &&
        c.scriptAccess &&
        a.type === "approve" &&
        (command.via === "notification" || command.via === "call")
      )
        throw new Rejected("Open the chat to allow this.");
      if (
        c.type === "approval" &&
        c.reviewInChat &&
        a.type === "approve" &&
        (command.via === "notification" || command.via === "call")
      )
        throw new Rejected("Open the chat to review and approve this change.");
      const always = a.type === "approve" && a.always === true;
      if (always && (command.via === "notification" || command.via === "call"))
        throw new Rejected("Open the chat to always allow this.");
      if (always && (c.type !== "approval" || !formsAlwaysOffered(screenAccessOf(s.bot), c)))
        throw new Rejected("Always allow covers form submits and this bot's own file shares only.");
      if (
        c.type === "question" &&
        a.type !== "dismissed" &&
        (a.type !== "option" || !c.options.some((o) => o.key === a.key))
      )
        throw new Rejected("Choose an option on this question.");
      if (
        (a.type === "option" && c.type !== "question") ||
        ((a.type === "approve" || a.type === "decline") && c.type !== "approval") ||
        (a.type === "handled" &&
          c.type !== "blocked" &&
          c.type !== "login" &&
          c.type !== "login-code" &&
          c.type !== "login-phone") ||
        (c.type === "approval" && a.type !== "approve" && a.type !== "decline" && a.type !== "dismissed")
      )
        throw new Rejected("That answer does not belong to this card.");
      if (c.type === "login-permission" && a.type === "login-permission") {
        if (card.fromThread && a.decision === "always")
          throw new Rejected("A coding thread's sign-in can only be allowed once.");
        if (c.choices && a.decision !== "no") {
          if (
            command.via === "notification" ||
            command.via === "call" ||
            a.decision !== "once" ||
            !a.choice ||
            !c.choices.includes(a.choice)
          )
            throw new Rejected("Choose a login on the private card.");
        } else if (a.choice) throw new Rejected("That choice does not belong to this card.");
      }
      const valid =
        c.type === "login" || c.type === "login-code"
          ? a.type === "secret" || a.type === "dismissed" || a.type === "handled"
          : c.type === "login-permission"
            ? a.type === "login-permission" || a.type === "dismissed"
            : c.type === "phone-access"
              ? a.type === "access" || a.type === "dismissed"
              : c.type === "dynamic"
                ? (hasFields(c) && a.type === "values") || (needsHim(c) && a.type === "dismissed")
                : a.type !== "secret" && a.type !== "login-permission" && a.type !== "access" && a.type !== "values";
      if (!valid) throw new Rejected("That answer does not belong to this card.");
      if (c.type === "dynamic" && a.type === "values") {
        const problem = answerProblem(c, a.values);
        if (problem) throw new Rejected(problem);
        if (typedAnswers(c, a.values).some(sensitiveFact))
          throw new Rejected("This goes to the bot, so it can't hold codes, passwords or card numbers.");
      }
      const echo = answerItem(c, a, command.botId, newId(), now);
      return [
        ...decideClose(
          state,
          card.id,
          {
            status: "answered",
            why: "answer",
            by: "you",
            via: command.via ?? "web",
            answer: a,
          },
          commandId,
        ),
        ...(always
          ? [
              {
                type: "bot.updated" as const,
                botId: command.botId,
                patch: { screenAccess: { ...screenAccessOf(s.bot), forms: "allow" as const } },
              },
            ]
          : []),
        ...(a.type === "approve" && c.type === "approval" && c.scriptAccess
          ? [
              {
                type: "bot.updated" as const,
                botId: command.botId,
                patch: { screenAccess: grantScripts(screenAccessOf(s.bot), c.scriptAccess) },
              },
            ]
          : []),
        ...(echo ? [{ type: "item.added" as const, item: echo }] : []),
      ];
    }
    case "card.answerGroup": {
      if (!mayAnswerGroupFrom(command.via)) throw new Rejected("Answer these on the full card in the chat.");
      const targets = groupAnswerTargets(state, command.botId, command.key, command.itemIds);
      if (!targets) throw new Rejected("These approvals no longer fit in one group. Review the chat and try again.");
      const { cards } = targets;
      if (!cards.length) throw new Rejected("Those approvals were already answered.");
      if (command.answer === "approve" && cards.some(({ card }) => (bindingOf(card)?.expiresAt ?? Infinity) <= now))
        throw new Rejected(EXPIRED);
      const answer = { type: command.answer };
      const closes = decideCloses(
        state,
        cards,
        () => ({
          status: "answered",
          why: "answer",
          by: "you",
          via: command.via ?? "web",
          answer,
          together: cards.length,
        }),
        commandId,
        now,
      );
      return [
        ...closes,
        ...cards.flatMap((card): EventBody[] => {
          const item = answerItem(card.card, answer, card.botId, newId(), now);
          return item ? [{ type: "item.added", item }] : [];
        }),
      ];
    }
    case "work.stop": {
      const { botId, workId, revision } = command;
      const work = bot(botId).works?.find((w) => w.id === workId);
      if (!work) throw new Rejected("This assignment has already ended.");
      if ((work.revision ?? 0) !== revision)
        throw new Rejected("The assignment changed. Check the update before stopping it.");
      if (work.stopping) return [];
      const waiting = Object.values(state.cards).filter(
        (c) => c.botId === botId && c.status === "open" && c.waiter.kind === "message" && c.waiter.workId === workId,
      );
      return [
        { type: "work.stopping", botId, workId, revision },
        ...decideCloses(
          state,
          waiting,
          () => ({ status: "withdrawn", why: "stopped", by: "you", via: "web" }),
          commandId,
          now,
        ),
      ];
    }
    case "turn.stop": {
      bot(command.botId);
      const cards = Object.values(state.cards).filter(
        (card) =>
          card.botId === command.botId &&
          card.status === "open" &&
          (card.waiter.kind === "tool" ||
            card.heldBy !== null ||
            (card.card.type === "approval" && card.card.screenAction !== undefined)),
      );
      const takeOvers: EventBody[] = [];
      for (const [resource, takeOver] of Object.entries(state.takeOvers)) {
        if (!takeOver.botIds.includes(command.botId) && !cards.some((card) => card.heldBy === resource)) continue;
        if (resource === DESKTOP && takeOver.botIds.some((id) => id !== command.botId)) continue;
        if (takeOver.cards.some((id) => state.cards[id]?.status === "open" && state.cards[id]?.botId !== command.botId))
          continue;
        takeOvers.push({ type: "takeover.ended", resource, how: "stopped", heldMs: Math.max(0, now - takeOver.since) });
        const held = state.leases[resource];
        if (held?.holder === HUMAN && held.epoch === takeOver.epoch)
          takeOvers.push({ type: "lease.changed", resource, holder: null, epoch: held.epoch });
      }
      return [
        ...takeOvers,
        ...endScreenReviews(state, command.botId, now, () => true),
        ...(state.bots[command.botId]?.cutOff?.length
          ? [{ type: "cutoff.changed" as const, botId: command.botId, tasks: [] }]
          : []),
        ...decideCloses(
          state,
          cards,
          () => ({ status: "withdrawn", why: "stopped", by: "you", via: "web" }),
          commandId,
          now,
        ),
      ];
    }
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
            source: command.source ?? "you said it",
            ...(command.until === undefined ? {} : { until: command.until }),
            at: now,
            pinned: false,
          },
        },
      ];
    case "fact.import":
      return planLegacyImport(state, command.facts, newId).events;
    case "memory.import.read":
      throw new Rejected("Read the source before saving an import.");
    case "memory.import.commit": {
      const draft = state.imports?.[command.importId];
      if (draft?.status !== "draft" || draft.expiresAt <= now)
        throw new Rejected("This import draft is no longer available.");
      return planDraftCommit(state, draft, now, newId);
    }
    case "memory.import.undo":
      return undoImport(state, command.importId, now);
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
        return [{ type: "fact.updated", factId: fact.id, patch: quiet }];
      }
      if (scope !== TEAM) bot(scope);
      if (!text || sensitiveFact(text))
        throw new Rejected("Facts cannot be empty or hold codes, passwords or card numbers.");
      if (!fact.workLog && isDuplicate(state, scope, text, fact.id))
        throw new Rejected("Already remembered in this memory or Everyone.");
      return [{ type: "fact.updated", factId: fact.id, patch }];
    }
    case "fact.remove":
      if (!state.facts[command.factId]) throw new Rejected("That fact is gone.");
      return [{ type: "fact.removed", factId: command.factId }];
    case "routine.add": {
      if (command.webhook) throw new Rejected("Set up a webhook using Routines or manage_chitti.");
      const refused = watchRefusal(bot(command.botId).bot.apps, command.schedule);
      if (refused) throw new Rejected(refused);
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
    }
    case "routine.update": {
      const routine = state.routines[command.routineId];
      if (!routine) throw new Rejected("That routine is gone.");
      const refused = command.patch.schedule
        ? watchRefusal(state.bots[routine.botId]?.bot.apps ?? [], command.patch.schedule)
        : null;
      if (refused) throw new Rejected(refused);
      return [{ type: "routine.updated", routineId: command.routineId, patch: command.patch }];
    }
    case "routine.remove": {
      const routine = state.routines[command.routineId];
      if (!routine) throw new Rejected("That routine is gone.");
      const github = routine.webhook?.github;
      return [{ type: "routine.removed", routineId: routine.id, ...(github ? { github } : {}) }];
    }
    case "device.register": {
      const known = state.devices[command.device.id];
      if (known && sameRegistration(known, command.device, now)) return [];
      return [{ type: "device.registered", device: { ...command.device, at: now } }];
    }
    case "device.remove":
      if (!state.devices[command.deviceId]) throw new Rejected("That device is gone.");
      return [{ type: "device.removed", deviceId: command.deviceId, reason: "removed" }];
    case "device.approve":
    case "device.deny":
      throw new Rejected("Decide this device request from Settings.");
    case "plugin.set":
      return [{ type: "plugin.set", plugin: command.plugin, on: command.on }];
    case "grant.remove":
      if (!state.bots[command.botId]?.grants?.some((grant) => grant.id === command.grantId))
        throw new Rejected("That saved approval is gone.");
      return [{ type: "grant.removed", botId: command.botId, grantId: command.grantId }];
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
      if (screen === "tab" && !command.botId) throw new Rejected("Choose the bot's browser first.");
      const resource = screen === "tab" && command.botId ? browserResource(command.botId) : DESKTOP;
      const held = state.leases[resource];
      if (held?.holder === HUMAN) throw new Rejected("You already have this screen open.");
      const epoch = nextEpoch(state.leases, resource);
      const botIds = resource === DESKTOP ? pausedByTakeOver(state.leases) : command.botId ? [command.botId] : [];
      if (held && state.bots[held.holder] && !botIds.includes(held.holder)) botIds.push(held.holder);
      const selected = command.itemId ? state.cards[command.itemId] : undefined;
      if (
        command.itemId &&
        (!selected ||
          selected.botId !== command.botId ||
          selected.status !== "open" ||
          selected.heldBy ||
          !["blocked", "watch", "login", "login-code", "login-phone"].includes(selected.type) ||
          (command.screen === "tab" && "screen" in selected.card && selected.card.screen !== "tab"))
      )
        throw new Rejected("That screen request is no longer available.");
      if (
        selected &&
        selected.botId === command.botId &&
        selected.status === "open" &&
        selected.waiter.kind === "tool" &&
        !selected.heldBy &&
        !botIds.includes(selected.botId)
      )
        botIds.push(selected.botId);
      const interrupted = Object.values(state.cards).filter(
        (card) =>
          card.status === "open" &&
          !card.heldBy &&
          ((card.waiter.kind === "tool" && botIds.includes(card.botId)) ||
            (card.card.type === "approval" &&
              card.card.screenAction?.kind === screen &&
              (screen === "desktop" || card.botId === command.botId))),
      );
      const candidates = interrupted.filter((c) =>
        c.card.type === "blocked"
          ? c.card.screen === screen
          : screen === "tab" && (c.type === "login" || c.type === "login-code" || c.type === "login-phone"),
      );
      const target =
        selected && selected.type !== "watch" ? selected : candidates.length === 1 ? candidates[0] : undefined;
      const heldCards = [...new Set([...interrupted.map((c) => c.id), ...(target ? [target.id] : [])])];
      const origin = screen === "tab" && command.botId ? state.bots[command.botId]?.turn?.origin : undefined;
      return [
        ...endScreenReviews(state, screen === "tab" ? command.botId : null, now, (surface) => surface === screen),
        { type: "lease.changed", resource, holder: HUMAN, epoch },
        {
          type: "takeover.started",
          resource,
          epoch,
          botIds,
          cards: heldCards,
          ...(heldCards.length ? { focusCardId: target?.id ?? null } : {}),
          ...(origin ? { origin } : {}),
        },
      ];
    }
    case "screen.give": {
      const resource = command.botId ? browserResource(command.botId) : DESKTOP;
      const held = state.leases[resource];
      if (
        !held &&
        !state.takeOvers[resource] &&
        command.epoch === undefined &&
        command.takeoverSeq === undefined &&
        !command.outcome &&
        (!command.botId || state.bots[command.botId])
      )
        return [];
      if (held?.holder !== HUMAN) throw new Rejected("You don't have this screen.");
      if (command.epoch !== undefined && held.epoch !== command.epoch)
        throw new Rejected("That screen handoff has ended.");
      const give: EventBody[] = [{ type: "lease.changed", resource, holder: null, epoch: held.epoch }];
      const takeOver = state.takeOvers[resource];
      if (command.outcome && (!command.botId || command.cancel || !command.takeoverSeq))
        throw new Rejected("Give back the current browser to report what happened.");
      if (command.takeoverSeq !== undefined && takeOver?.seq !== command.takeoverSeq)
        throw new Rejected("That screen handoff has ended.");
      if (!takeOver) return give;
      const cards = takeOver.cards.flatMap((id) => {
        const card = state.cards[id];
        return card?.heldBy === resource && card.status === "open" ? [card] : [];
      });
      const outcome = command.outcome ? { outcome: command.outcome } : {};
      const resume: EventBody[] = [];
      if (!command.cancel && command.botId) {
        const s = bot(command.botId);
        const corrections = (s.queue ?? []).filter(
          (entry) =>
            entry.itemId &&
            !entry.routine &&
            !entry.workerReport &&
            !entry.reportId &&
            !entry.voiceCallId &&
            !entry.voiceRequestId &&
            (!entry.answerId || entry.answerId.startsWith("typed:")) &&
            s.items.some((item) => item.kind === "user" && item.id === entry.itemId),
        );
        const queue = (s.queue ?? []).filter((entry) => !corrections.includes(entry));
        const note = !command.outcome
          ? `Kausthubh took over the screen for ${Math.round(command.heldMs / 1000)} seconds and gave it back. Inspect the current tab before continuing. No outcome was reported.`
          : command.outcome === "finished"
            ? "Kausthubh says he finished the browser step. Do not repeat it. Inspect the current tab and verify the result before continuing."
            : "Kausthubh could not finish the browser step. Inspect the current tab. Try a different permitted route or explain the remaining blocker. Do not repeat the same handoff.";
        const text = `${note} Giving back control does not authorize a payment, send or submission. Follow the latest correction.`;
        const merge =
          corrections.length > 0 && (command.outcome || cards.length || takeOver.origin || corrections.length > 1);
        if (merge) {
          const [first, ...later] = corrections;
          queue.unshift({
            ...first!,
            text: `${first!.text}\n\n${text}`,
            answerId: `browser:${takeOver.seq}`,
            origin: takeOver.origin ?? first!.origin,
            reportUpdates: [
              ...(first!.reportUpdates ?? []),
              ...later.flatMap((entry) => {
                const source = s.items.find((item) => item.id === entry.itemId);
                return [
                  {
                    itemId: entry.itemId,
                    text: entry.text,
                    images: entry.images,
                    ...(source?.kind === "user" && source.privateToChat ? { privateToChat: true as const } : {}),
                  },
                  ...(entry.reportUpdates ?? []),
                ];
              }),
            ],
          });
        } else if (command.outcome && (takeOver.origin || cards.length || s.cutOff?.length)) {
          queue.unshift({
            text,
            itemId: null,
            images: [],
            answerId: `browser:${takeOver.seq}`,
            origin: takeOver.origin,
          });
        }
        if (merge || queue.length > (s.queue?.length ?? 0))
          resume.push({ type: "queue.changed", botId: command.botId, queue });
      }
      return [
        ...give,
        {
          type: "takeover.ended",
          resource,
          how: command.cancel ? "closed" : "gave-back",
          heldMs: command.heldMs,
          ...outcome,
        },
        ...decideCloses(
          state,
          cards,
          (card) =>
            !command.cancel &&
            (takeOver.focusCardId === undefined ? takeOver.cards.length === 1 : card.id === takeOver.focusCardId) &&
            (card.type === "blocked" ||
              card.type === "login" ||
              card.type === "login-code" ||
              card.type === "login-phone")
              ? {
                  status: "answered",
                  why: "took-over",
                  by: "you",
                  via: "web",
                  answer: { type: "handled", how: "took-over", heldMs: command.heldMs, ...outcome },
                }
              : { status: "withdrawn", why: "take-over-closed", by: "you", via: "web" },
          commandId,
          now,
        ).filter((event) => !resume.length || event.type !== "queue.changed"),
        ...resume,
      ];
    }
    case "routine.run": {
      const routine = state.routines[command.routineId];
      if (!routine) throw new Rejected("That routine is gone.");
      if (bot(routine.botId).bot.paused) throw new Rejected("Resume this bot before running its routine.");
      if (routine.schedule.kind === "webhook" || isWatch(routine.schedule))
        throw new Rejected("This routine runs when what it watches for arrives.");
      return [{ type: "routine.ran", routineId: command.routineId, source: "manual" }];
    }
    case "run.dismiss":
      return Object.hasOwn(state.failedRuns ?? {}, command.runId)
        ? [{ type: "run.dismissed", runId: command.runId }]
        : [];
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
