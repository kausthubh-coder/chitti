import { approvalScreen, ruleOffered } from "@chitti/core/approval.logic";
import { groupAnswerTargets, mayAnswerGroupFrom } from "@chitti/core/approvalGroup.logic";
import { botName, MAX_PINS, newBotAppearance, PIN_LIMIT, pinnedBots } from "@chitti/core/bots.logic";
import { asksForTypedAnswer } from "@chitti/core/cards.logic";
import { isTalk, myReaction, needsHim, quoteOf, quoteSelection } from "@chitti/core/chat.logic";
import { NEW_CODING_ACCESS } from "@chitti/core/coding.logic";
import { sameRegistration } from "@chitti/core/devices.logic";
import { answerProblem, hasFields, typedAnswers } from "@chitti/core/dynamicCard.logic";
import { cardAsSent, editableEmail, editProblem, emailWords, sameEmail } from "@chitti/core/emailEdit.logic";
import { inboxGuard, pendingHandoff } from "@chitti/core/handoffs.logic";
import { phoneApp } from "@chitti/core/phone.logic";
import { botCanUsePlugin, botMayUsePlugin, pluginApp, pluginOn } from "@chitti/core/plugins.logic";
import {
  APPS,
  type AppState,
  type BotState,
  browserResource,
  type CardAnswer,
  type CardState,
  type CloseSurface,
  type Command,
  DESKTOP,
  type EmailEdit,
  type EventBody,
  HUMAN,
  JOB_MAX,
  type Rule,
  type RuleDraft,
  TEAM,
  type Trigger,
} from "@chitti/core/protocol";
import { ownWords } from "@chitti/core/questions.logic";
import { canUndo, replacedBy, sameScope, winsOver } from "@chitti/core/rules.logic";
import { scheduleProblem } from "@chitti/core/schedule.logic";
import { grantScripts, screenAccessOf } from "@chitti/core/screenAccess.logic";
import { alwaysOffer } from "@chitti/core/settled.logic";
import { isWatch, watchNeeds } from "@chitti/core/signals.logic";
import { startingJob } from "../bots/jobs.ts";
import { scrubSpeech } from "../calls/calls.logic.ts";
import { answerItem } from "../cards/answers.logic.ts";
import { bindingOf, EXPIRED } from "../cards/execution.ts";
import { decideClose, decideCloses } from "../cards/ledger.ts";
import { datedTag } from "../chat/chat.logic.ts";
import { nextEpoch } from "../leases/leases.logic.ts";
import { sensitiveText } from "../memory/safeText.logic.ts";
import { pagePath } from "../pages/pages.logic.ts";

export class Rejected extends Error {}

function oneCto(state: AppState, botId: string, apps: readonly string[]) {
  if (!botMayUsePlugin(apps, "cto")) return;
  const other = Object.values(state.bots).find((s) => s.bot.id !== botId && botMayUsePlugin(s.bot.apps, "cto"));
  if (other) throw new Rejected(`${botName(other.bot)} already takes coding requests. Take that away from it first.`);
}

const withoutApp = (s: BotState, app: string): BotState => ({
  ...s,
  bot: { ...s.bot, apps: s.bot.apps.filter((a) => a !== app) },
});

export function watchRefusal(apps: readonly string[], trigger: Trigger): string | null {
  const needs = watchNeeds(apps, trigger);
  return needs ? `This bot can't use ${needs} yet, so it can't watch it. Give it access first.` : null;
}

export const MAX_RULES = 200;

export function saveRule(state: AppState, draft: RuleDraft, id: string, now: number): EventBody[] {
  const { rules } = state;
  if (draft.botId && !state.bots[draft.botId]) throw new Rejected(`There's no bot named ${draft.botId}.`);
  const { [id]: _, ...others } = rules;
  const winner = winsOver(others, draft);
  if (winner) throw new Rejected("A stricter rule covers this already. Change or remove that one first.");
  const replaced = replacedBy(others, draft);
  if (Object.keys(others).length - replaced.length >= MAX_RULES)
    throw new Rejected("There are too many rules. Remove one first.");
  const { inRoutines, ...plain } = draft;
  const rule: Rule = {
    ...plain,
    ...(inRoutines && draft.says === "does" ? { inRoutines } : {}),
    kinds: [...new Set(draft.kinds)],
    id,
    savedAt: now,
  };
  return [...replaced.map((old) => ({ type: "rule.removed" as const, ruleId: old.id })), { type: "rule.saved", rule }];
}

const sameRule = (a: Rule, b: Rule) => a.id === b.id && a.says === b.says && sameScope(a, b);

const sameAnswer = (a: CardAnswer, b: CardAnswer) =>
  a.type !== "approve" ||
  b.type !== "approve" ||
  (a.email && b.email ? sameEmail(a.email, b.email) : a.email === b.email);

function checkEdit({ card, waiter }: CardState, edit: EmailEdit, via: CloseSurface | undefined) {
  const about = editableEmail(card);
  if (!about) throw new Rejected("This email can't be changed on its card.");
  if (via === "notification" || via === "call") throw new Rejected("Open the chat to send your changed email.");
  const problem = editProblem(about, edit);
  if (problem) throw new Rejected(problem);
  const chittiSends = waiter.kind === "message" && waiter.runs;
  if (!chittiSends && sensitiveText(emailWords(edit)) && !sensitiveText(emailWords(about.email)))
    throw new Rejected("The bot types this one, so it can't hold codes, passwords or card numbers.");
}

const NO_SECRETS = "This goes to the bot, so it can't hold codes, passwords or card numbers.";
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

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
  switch (command.type) {
    case "assist.context":
      return [];
    case "bot.pin": {
      const target = bot(command.botId).bot;
      if (command.pinned === (typeof target.pinnedAt === "number")) return [];
      const pins = pinnedBots(state);
      if (command.pinned && pins.length >= MAX_PINS) throw new Rejected(PIN_LIMIT);
      const pinnedAt = command.pinned ? Math.max(now, (pins.at(-1)?.bot.pinnedAt ?? 0) + 1) : null;
      return [{ type: "bot.updated", botId: target.id, patch: { pinnedAt } }];
    }
    case "bot.create": {
      if (command.id === TEAM) throw new Rejected("That name is reserved for Everyone memory.");
      oneCto(state, command.id, command.apps);
      if (state.bots[command.id]) throw new Rejected(`There's already a bot named ${command.id}.`);
      const senders = command.handoffFrom ?? [];
      if (new Set(senders).size !== senders.length || senders.includes(command.id))
        throw new Rejected("Choose each other bot only once.");
      for (const sender of senders) bot(sender);
      if (command.peerGuard || senders.length) {
        const ids = senders.toSorted();
        const expected = ids.map((id) => ({ id, seq: bot(id).createdSeq ?? 0 }));
        if (JSON.stringify(command.peerGuard) !== JSON.stringify(expected))
          throw new Rejected("Your bots changed. Review the senders again.");
      }
      const name = command.name?.trim();
      const reserved = new Set([
        TEAM,
        "constructor",
        ...Object.values(state.bots).flatMap(({ bot }) => [bot.id, botName(bot).toLowerCase()]),
      ]);
      if (reserved.has(command.id) || (name && reserved.has(name.toLowerCase())))
        throw new Rejected("Choose a different bot name.");
      const job = startingJob(command.job, command.template);
      if (job.length > JOB_MAX)
        throw new Rejected(
          `With the ${command.template} template, that job is over ${JOB_MAX.toLocaleString("en-US")} characters by ${job.length - JOB_MAX}. Shorten it.`,
        );
      const appearance = newBotAppearance(state);
      const events: EventBody[] = [
        {
          type: "bot.created",
          bot: {
            id: command.id,
            color: command.color ?? appearance.color,
            blob: command.blob ?? appearance.blob,
            ...(command.accessory ? { accessory: command.accessory } : {}),
            ...(name && name !== command.id ? { name } : {}),
            job,
            task: "",
            apps: command.apps,
            ...(command.screenAccess ? { screenAccess: command.screenAccess } : {}),
            ...(botMayUsePlugin(command.apps, "t3") ? { coding: NEW_CODING_ACCESS } : {}),
            skills: command.skills ?? [],
            createdAt: now,
            ...(command.template ? { template: command.template } : {}),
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
          {
            type: "queue.changed",
            botId,
            queue: [{ itemId, text: `${datedTag({ id: itemId, at: now })} ${text}`, images: [] }],
          },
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
        throw new Rejected("This skill was renamed elsewhere. Open it again to see its new name.");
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
      if (command.patch.apps) oneCto(state, command.botId, command.patch.apps);
      const startsCoding =
        botMayUsePlugin(command.patch.apps ?? [], "t3") && !botMayUsePlugin(target.apps, "t3") && !target.coding;
      const patch = startsCoding ? { coding: NEW_CODING_ACCESS, ...command.patch } : command.patch;
      const name = patch.name?.trim();
      if (name === undefined) return [{ type: "bot.updated", botId: command.botId, patch }];
      const others = Object.values(state.bots)
        .map((s) => s.bot)
        .filter((b) => b.id !== command.botId);
      const sameName = others.find((b) => botName(b).toLowerCase() === name.toLowerCase());
      if (name && sameName) throw new Rejected(`There's already a bot named ${botName(sameName)}.`);
      const sameId = others.find((b) => b.id === name.toLowerCase());
      if (sameId) throw new Rejected(`There's already a bot named ${sameId.id}.`);
      return [{ type: "bot.updated", botId: command.botId, patch: { ...patch, name } }];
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
      const page = command.part && state.pages?.[command.part.pageId];
      if (command.part && page?.botId !== command.botId) throw new Rejected("That page is gone.");
      const attachments = command.attachments ?? [];
      if (!command.text.trim() && !attachments.length) throw new Rejected("Write something or attach a file.");
      if (attachments.some((a) => pagePath(a.path) !== a.path))
        throw new Rejected(`That attachment isn't in ${command.botId}'s folder.`);
      const { voiceNote } = command;
      if (voiceNote && !attachments.some((a) => a.path === voiceNote.path))
        throw new Rejected("Attach the recording to its voice message.");
      if (voiceNote?.original && pagePath(voiceNote.original) !== voiceNote.original)
        throw new Rejected(`That recording isn't in ${command.botId}'s folder.`);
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
            id: UUID.test(commandId) ? commandId : newId(),
            botId: command.botId,
            at: now,
            text: s.call?.status === "live" ? scrubSpeech(command.text.trim()) : command.text.trim(),
            ...(questions.length || (isTalk(original) && original.privateToChat)
              ? { privateToChat: true as const }
              : {}),
            ...(attachments.length ? { attachments } : {}),
            ...(voiceNote ? { voiceNote } : {}),
            ...(quote ? { replyTo: quote } : {}),
            ...(command.part && page ? { part: { ...command.part, title: page.title, file: page.file } } : {}),
          },
        },
        ...decideCloses(
          state,
          questions.length === 1 ? questions : [],
          () => ({ status: "answered", why: "typed", by: "you", via: "web" }),
          commandId,
          now,
        ),
      ];
    }
    case "chat.read":
      return bot(command.botId).readAt === command.readAt ? [] : [command];
    case "chat.react": {
      const item = bot(command.botId).items.find((i) => i.id === command.itemId);
      if (!isTalk(item)) throw new Rejected("That message is gone.");
      if ((myReaction(item) ?? null) === command.emoji) return [];
      return [{ type: "reaction.set", botId: command.botId, itemId: item.id, by: HUMAN, emoji: command.emoji }];
    }
    case "account.name": {
      const { app, account, label } = command;
      const taken = Object.entries(state.accountLabels).some(
        ([path, other]) =>
          path.startsWith(`${app}/`) && path !== `${app}/${account}` && other.toLowerCase() === label?.toLowerCase(),
      );
      if (taken) throw new Rejected(`Another account here is already called ${label}.`);
      if ((state.accountLabels[`${app}/${account}`] ?? null) === label) return [];
      return [{ type: "account.named", app, account, label }];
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
          card.close?.answer?.type === command.answer.type &&
          sameAnswer(card.close.answer, command.answer)
        )
          return [];
        throw new Rejected("That card was already answered.");
      }
      const c = card.card;
      if ((command.via === "call" || command.via === "notification") && c.type === "approval" && c.answerOnCard)
        throw new Rejected("Answer this approval on the card.");
      const a = command.answer;
      if (a.type === "connected" || (c.type === "connect" && a.type !== "dismissed"))
        throw new Rejected("Finish connecting it on the card.");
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
        (c.scriptAccess || c.ruleChange) &&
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
      const offered = always && c.type === "approval" ? ruleOffered(c, command.botId) : null;
      const change = a.type === "approve" && c.type === "approval" ? c.ruleChange : undefined;
      const written = c.type === "approval" ? (c.written?.length ?? 0) : 0;
      if (a.type === "approve" && a.written && (!written || a.written.length !== written))
        throw new Rejected("That answer does not belong to this card.");
      if (a.type === "approve" && a.email) checkEdit(card, a.email, command.via);
      if (a.type === "approve" && card.editing && (command.via === "notification" || command.via === "call"))
        throw new Rejected("You're changing this email. Open the chat to send it.");
      if (a.type === "approve" && a.rule && !change?.draft)
        throw new Rejected("That answer does not belong to this card.");
      const was = change?.was;
      const current = was && state.rules[was.id];
      if (was && (!current || !sameRule(current, was)))
        throw new Rejected("That rule changed. Ask the bot again, or change it yourself in Settings.");
      if (always && !offered) throw new Rejected("Always allow doesn't cover this approval.");
      if (
        c.type === "question" &&
        a.type !== "dismissed" &&
        !ownWords(c, a) &&
        (a.type !== "option" || !c.options.some((o) => o.key === a.key))
      )
        throw new Rejected("Choose an option on this question.");
      if (
        (a.type === "option" && c.type !== "question") ||
        ((a.type === "approve" || a.type === "decline") && c.type !== "approval") ||
        (a.type === "handled" && c.type !== "blocked") ||
        (c.type === "approval" && a.type !== "approve" && a.type !== "decline" && a.type !== "dismissed")
      )
        throw new Rejected("That answer does not belong to this card.");
      if (c.type === "login-permission" && a.type === "login-permission") {
        if (card.fromThread && a.decision === "always")
          throw new Rejected("A coding thread's sign-in can only be allowed once.");
        if (c.saved && a.decision === "always") throw new Rejected("A saved card is asked for every time.");
        if (c.choices && a.decision !== "no") {
          if (command.via === "notification" || command.via === "call" || !a.choice || !c.choices.includes(a.choice))
            throw new Rejected(`Choose a ${c.saved ?? "login"} on the private card.`);
        } else if (a.choice) throw new Rejected("That choice does not belong to this card.");
      }
      const valid =
        c.type === "login-permission"
          ? a.type === "login-permission" || a.type === "dismissed"
          : c.type === "phone-access"
            ? a.type === "access" || a.type === "dismissed"
            : c.type === "dynamic"
              ? (hasFields(c) && a.type === "values") || (needsHim(c) && a.type === "dismissed")
              : a.type !== "login-permission" && a.type !== "access" && (a.type !== "values" || c.type === "question");
      if (!valid) throw new Rejected("That answer does not belong to this card.");
      if (c.type === "dynamic" && a.type === "values") {
        const problem = answerProblem(c, a.values);
        if (problem) throw new Rejected(problem);
        if (typedAnswers(c, a.values).some(sensitiveText)) throw new Rejected(NO_SECRETS);
      }
      if (c.type === "question" && sensitiveText(ownWords(c, a) ?? "")) throw new Rejected(NO_SECRETS);
      const echo = answerItem(cardAsSent(c, a), a, command.botId, newId(), now);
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
        ...(offered ? saveRule(state, offered, newId(), now) : []),
        ...(change?.draft && a.type === "approve"
          ? saveRule(state, a.rule ?? change.draft, was?.id ?? newId(), now)
          : change && was
            ? [{ type: "rule.removed" as const, ruleId: was.id }]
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
      const { emails = {} } = command;
      if (Object.keys(emails).some((id) => command.answer !== "approve" || !cards.some((card) => card.id === id)))
        throw new Rejected("That answer does not belong to this card.");
      const answerTo = ({ id }: CardState): CardAnswer =>
        emails[id] ? { type: "approve", email: emails[id] } : { type: command.answer };
      for (const card of cards) if (emails[card.id]) checkEdit(card, emails[card.id]!, command.via);
      const closes = decideCloses(
        state,
        cards,
        (card) => ({
          status: "answered",
          why: "answer",
          by: "you",
          via: command.via ?? "web",
          answer: answerTo(card),
          together: cards.length,
        }),
        commandId,
        now,
      );
      return [
        ...closes,
        ...cards.flatMap((card): EventBody[] => {
          const answer = answerTo(card);
          const item = answerItem(cardAsSent(card.card, answer), answer, card.botId, newId(), now);
          return item ? [{ type: "item.added", item }] : [];
        }),
      ];
    }
    case "card.editing": {
      const card = state.cards[command.itemId];
      if (card?.botId !== command.botId || card.status !== "open") throw new Rejected("That card is gone.");
      if (command.on && !editableEmail(card.card)) throw new Rejected("This card can't be changed.");
      return Boolean(card.editing) === command.on ? [] : [command];
    }
    case "card.always": {
      const s = bot(command.botId);
      const card = state.cards[command.itemId];
      const offer = card?.botId === command.botId ? alwaysOffer(state, card) : null;
      if (!offer) throw new Rejected("Always allow doesn't cover this card.");
      const { botId } = command;
      if (offer.kind === "rule") return saveRule(state, command.rule ?? offer.rule, newId(), now);
      if (command.rule) throw new Rejected("Always allow doesn't cover this card.");
      if (offer.kind === "login") return [{ type: "login.access", login: offer.login, botId, access: "allow" }];
      return [{ type: "bot.updated", botId, patch: { apps: [...s.bot.apps, phoneApp(offer.plugin)] } }];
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
    case "chat.reset":
    case "turn.stop": {
      const resetting = command.type === "chat.reset";
      if (bot(command.botId).call && resetting) throw new Rejected("End the call first.");
      const cards = Object.values(state.cards).filter(
        (card) =>
          card.botId === command.botId &&
          card.status === "open" &&
          (card.waiter.kind === "tool" ||
            (card.waiter.kind === "message" && (resetting || card.waiter.runs)) ||
            card.heldBy !== null ||
            (card.card.type === "approval" && card.card.site !== undefined)),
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
        ...(resetting ? [{ type: "chat.reset" as const, botId: command.botId }] : []),
      ];
    }
    case "routine.add": {
      if (command.webhook) throw new Rejected("Set up a webhook using Routines or manage_chitti.");
      const refused = watchRefusal(bot(command.botId).bot.apps, command.schedule);
      const problem = refused ?? scheduleProblem(command.schedule, now);
      if (problem) throw new Rejected(problem);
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
      const { schedule = routine.schedule, enabled = routine.enabled } = command.patch;
      const starts = JSON.stringify(schedule) !== JSON.stringify(routine.schedule) || (enabled && !routine.enabled);
      const problem = refused ?? (starts ? scheduleProblem(schedule, now, routine.schedule) : null);
      if (problem) throw new Rejected(problem);
      return [{ type: "routine.updated", routineId: command.routineId, patch: command.patch }];
    }
    case "routine.remove": {
      const routine = state.routines[command.routineId];
      if (!routine) throw new Rejected("That routine is gone.");
      const github = routine.webhook?.github;
      return [{ type: "routine.removed", routineId: routine.id, ...(github ? { github } : {}) }];
    }
    case "page.remove": {
      const page = state.pages?.[command.pageId];
      if (!page) throw new Rejected("That page is gone.");
      return [
        { type: "page.removed", pageId: page.id },
        ...(page.routineId && state.routines[page.routineId]
          ? [{ type: "routine.removed" as const, routineId: page.routineId }]
          : []),
      ];
    }
    case "page.unshare": {
      if (!state.pages?.[command.pageId]?.share) throw new Rejected("That page isn't shared.");
      return [{ type: "page.shared", pageId: command.pageId, share: null }];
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
    case "notifications.set":
      return [{ type: "notifications.set", on: command.on }];
    case "plugin.give": {
      const target = bot(command.botId).bot;
      if (botCanUsePlugin(state, target, command.plugin)) return [];
      const app = pluginApp(command.plugin);
      const leftovers = pluginOn(state, command.plugin)
        ? []
        : Object.values(state.bots).filter((s) => s.bot.id !== target.id && s.bot.apps.includes(app));
      const apps = [...new Set([...target.apps, app])];
      const cleared = {
        ...state,
        bots: { ...state.bots, ...Object.fromEntries(leftovers.map((s) => [s.bot.id, withoutApp(s, app)])) },
      };
      return [
        ...leftovers.map((s) => ({
          type: "bot.updated" as const,
          botId: s.bot.id,
          patch: { apps: withoutApp(s, app).bot.apps },
        })),
        ...decide(cleared, { type: "bot.update", botId: target.id, patch: { apps } }, now, newId),
        ...(pluginOn(state, command.plugin) ? [] : [{ type: "plugin.set" as const, plugin: command.plugin, on: true }]),
      ];
    }
    case "rule.save":
      if (command.id && !state.rules[command.id]) throw new Rejected("That rule is gone.");
      return saveRule(state, command.draft, command.id ?? newId(), now);
    case "rule.remove":
      if (!state.rules[command.ruleId]) throw new Rejected("That rule is gone.");
      return [{ type: "rule.removed", ruleId: command.ruleId }];
    case "rule.undo": {
      const line = bot(command.botId).items.find((item) => item.id === command.itemId);
      if (line?.kind !== "note" || !line.rule || !canUndo(state, line))
        throw new Rejected("That rule changed since then.");
      return [
        { type: "rule.removed", ruleId: line.rule.id },
        ...line.rule.undo.map((rule) => ({ type: "rule.saved" as const, rule })),
      ];
    }
    case "login.access":
      bot(command.botId);
      return [command];
    case "site.signIn":
      return [command];
    case "screen.take": {
      if (command.botId) bot(command.botId);
      const screen = command.screen ?? "desktop";
      if (screen === "tab" && !command.botId) throw new Rejected("Choose the bot's browser first.");
      const resource = screen === "tab" && command.botId ? browserResource(command.botId) : DESKTOP;
      const held = state.leases[resource];
      if (held?.holder === HUMAN) throw new Rejected("You already have this screen open.");
      const epoch = nextEpoch(state.leases, resource);
      const botIds = screen === "tab" ? [command.botId!] : [];
      const appsHolder = state.leases[APPS]?.holder;
      if (screen === "desktop" && appsHolder && state.bots[appsHolder]) botIds.push(appsHolder);
      const selected = command.itemId ? state.cards[command.itemId] : undefined;
      if (
        command.itemId &&
        (!selected ||
          selected.botId !== command.botId ||
          selected.status !== "open" ||
          selected.heldBy ||
          !["blocked", "watch", "approval"].includes(selected.type) ||
          (selected.card.type === "approval" && approvalScreen(selected.card) !== screen) ||
          (command.screen === "tab" && "screen" in selected.card && selected.card.screen !== "tab"))
      )
        throw new Rejected("That screen request is no longer available.");
      if (selected && !botIds.includes(selected.botId)) botIds.push(selected.botId);
      const waiting = Object.values(state.cards).filter(
        (card) =>
          card.status === "open" &&
          !card.heldBy &&
          card.card.type === "blocked" &&
          card.card.screen === screen &&
          (screen === "desktop" || card.botId === command.botId),
      );
      const target = selected && selected.type !== "watch" ? selected : waiting.length === 1 ? waiting[0] : undefined;
      return [
        { type: "lease.changed", resource, holder: HUMAN, epoch },
        { type: "takeover.started", resource, epoch, botIds, cards: target ? [target.id] : [] },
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
      return [
        ...give,
        {
          type: "takeover.ended",
          resource,
          how: command.cancel ? "closed" : "gave-back",
          heldMs: command.heldMs,
          ...outcome,
        },
        ...(command.cancel
          ? []
          : decideCloses(
              state,
              cards,
              () => ({
                status: "answered",
                why: "took-over",
                by: "you",
                via: "web",
                answer: { type: "handled", how: "took-over", heldMs: command.heldMs, ...outcome },
              }),
              commandId,
              now,
            )),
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
