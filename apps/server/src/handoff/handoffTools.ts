import { botName } from "@chitti/core/bots.logic";
import type { AppState, Handoff, HandoffClosed, RunOrigin } from "@chitti/core/protocol";
import { z } from "zod";
import { answerForThread, looksLikeKey, threadIdOf } from "../cto/cto.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import type { PluginGate } from "../plugins/plugins.ts";
import { defineTool } from "../tools/gateway.ts";

export const OPEN_HANDOFFS_PER_BOT = 3;

const isOpen = (h: Handoff) => !h.answer && !h.closed;
const openTo = (state: AppState, botId: string) =>
  Object.values(state.handoffs).filter((h) => h.to === botId && isOpen(h));
const quote = (task: string) => `"${task.slice(0, 120)}"`;

export const askTag = (id: string) => `handoff ${id}]`;
const questionWaiting = (state: AppState, h: Handoff) =>
  (state.bots[h.to]?.queue ?? []).some((m) => m.text.includes(askTag(h.id)));

const askerOf = (h: Pick<Handoff, "from" | "thread">) => (h.thread ? `the ${h.thread.project} thread` : h.from);

export const nudgeText = (h: Handoff) =>
  `You haven't answered handoff ${h.id} from ${askerOf(h)} yet (${quote(h.task)}). Answer it now with reply_bot and handoff ${h.id}, even if the answer is that you can't do it. If this turn ends without that, ${askerOf(h)} is told you didn't answer.`;

export const closedText = (h: Handoff, reason: HandoffClosed) =>
  reason === "stopped"
    ? `Handoff ${h.id} to ${h.to} is closed: Kausthubh stopped ${h.to} before it answered (${quote(h.task)}). Don't ask ${h.to} again unless he says so.`
    : `Handoff ${h.id} to ${h.to} is closed: ${h.to} didn't answer (${quote(h.task)}), even after a reminder. If Kausthubh was waiting on it, tell him in one short line.`;

export const closedForThread = (botName: string, h: Handoff, reason: HandoffClosed) =>
  `[Chitti] Re: "${h.task.length > 120 ? `${h.task.slice(0, 119)}…` : h.task}"\n\n${
    reason === "stopped"
      ? `Kausthubh stopped ${botName} before it answered, so this request is closed. Don't ask again unless he says so.`
      : `${botName} didn't answer, even after a reminder, so this request is closed. Ask again if you still need it, or ask Kausthubh.`
  }`;

export function followUpHandoffs(deps: {
  log: EventLog;
  tell: (botId: string, text: string, origin: RunOrigin) => void;
  toThread: (threadId: string, text: string) => Promise<void>;
  report?: (line: string) => void;
}) {
  const { log, tell } = deps;
  const close = (h: Handoff, reason: HandoffClosed) => {
    log.append({ type: "handoff.closed", handoffId: h.id, reason });
    const threadId = h.thread ? threadIdOf(h.from) : "";
    if (!h.thread) tell(h.from, closedText(h, reason), { type: "handoff", fromBotId: h.to });
    else if (threadId) {
      const bot = log.state().bots[h.to]?.bot;
      deps
        .toThread(threadId, closedForThread(bot ? botName(bot) : h.to, h, reason))
        .catch((error) => deps.report?.(`couldn't tell thread ${threadId} handoff ${h.id} closed: ${error}`));
    }
  };
  const turnEnded = (botId: string) => {
    const state = log.state();
    const open = openTo(state, botId).filter((h) => !questionWaiting(state, h));
    for (const h of open.filter((o) => o.nudgedAt !== null)) close(h, "unanswered");
    const nudge = open.filter((o) => o.nudgedAt === null);
    for (const h of nudge) log.append({ type: "handoff.nudged", handoffId: h.id });
    if (nudge[0]) tell(botId, nudge.map(nudgeText).join("\n\n"), { type: "handoff", fromBotId: nudge[0].from });
  };
  log.subscribe((event) => {
    if (event.type === "turn.ended") turnEnded(event.botId);
  });
  return {
    stopped(botId: string) {
      for (const h of openTo(log.state(), botId)) close(h, "stopped");
    },
    restarted(running: readonly string[]) {
      const idle = new Set(
        Object.values(log.state().handoffs)
          .filter(isOpen)
          .map((h) => h.to),
      );
      for (const botId of idle) if (!running.includes(botId)) turnEnded(botId);
    },
  };
}

export function handoffTools(deps: {
  log: EventLog;
  gate: PluginGate;
  tell: (botId: string, text: string, origin: RunOrigin) => void;
  toThread: (threadId: string, text: string) => Promise<void>;
  newId: () => string;
}) {
  const { log, gate, tell, newId } = deps;
  const openFrom = (botId: string) => Object.values(log.state().handoffs).filter((h) => h.from === botId && isOpen(h));

  const askBot = defineTool({
    name: "ask_bot",
    managerOnly: true,
    available: gate.available("handoff"),
    description:
      "Hand a task or question to another of Kausthubh's bots when it belongs to that bot's job, accounts or approvals. Leave out bot to see who's on the team. It returns right away; the bot's answer arrives later as a message starting with [its name]. Write the task like a brief: what's wanted, what you know, what done looks like.",
    input: z.object({
      bot: z.string().max(24).optional().describe("The bot to ask, e.g. school"),
      task: z.string().min(3).max(4000).optional(),
    }),
    async run({ bot, task }, { botId, signal }) {
      const bots = Object.values(log.state().bots).filter((s) => s.bot.id !== botId);
      if (!bot || !task)
        return bots.length
          ? bots.map((s) => `- ${s.bot.id}: ${s.bot.about || "no description"}`).join("\n")
          : "You're the only bot.";
      if (bot === botId) return "That's you. Do it yourself.";
      if (!log.state().bots[bot]) return `There's no bot named ${bot}. Call ask_bot without a bot to see the team.`;
      if (openFrom(botId).length >= OPEN_HANDOFFS_PER_BOT)
        return `You already have ${OPEN_HANDOFFS_PER_BOT} questions out to other bots. Wait for their answers first.`;
      return gate.perform(
        "handoff",
        "write",
        botId,
        "ask_bot",
        { title: `Let ${botId} ask ${bot}?`, rows: [["To", bot]], preview: task },
        signal,
        () => ({ bot, botCreated: log.state().bots[bot]?.createdSeq, task }),
        () => {
          const id = newId();
          log.append({ type: "handoff.asked", handoff: { id, from: botId, to: bot, task } });
          tell(
            bot,
            `[from ${botId}, ${askTag(id)} ${task}\n\n(${botId} is another of Kausthubh's bots. Follow your own rules for unattended work. When you have the answer, send it back with reply_bot and handoff ${id}. The asking bot tells him your answer, so keep anything you post in this chat to one short line.)`,
            { type: "handoff", fromBotId: botId },
          );
          return `Sent to ${bot}. Its answer arrives later as a message starting with [${bot}].`;
        },
      );
    },
  });

  const replyBot = defineTool({
    name: "reply_bot",
    available: (botId) => openTo(log.state(), botId).length > 0,
    description:
      "Send your answer back to a bot that handed you a task with ask_bot. Give the handoff id from its message. Include exact facts (dates, links, names) and anything still waiting on Kausthubh.",
    input: z.object({
      handoff: z.string().max(64),
      answer: z.string().min(1).max(8000),
    }),
    async run({ handoff, answer }, { botId }) {
      const h = log.state().handoffs[handoff];
      if (!h || h.to !== botId)
        return `No open handoff ${handoff} for you. Open ones: ${
          openTo(log.state(), botId)
            .map((o) => `${o.id} from ${askerOf(o)}`)
            .join(", ") || "none"
        }.`;
      if (h.answer) return `You already answered ${askerOf(h)} on that one.`;
      if (h.closed) return `That handoff is closed, and ${askerOf(h)} was told you didn't answer.`;
      if (h.thread) {
        if (looksLikeKey(answer))
          return "That answer looks like it holds a key, token or password. Put the secret where it belongs (the service's environment settings) and tell the thread it's set, without the value.";
        const threadId = threadIdOf(h.from);
        const me = log.state().bots[botId]?.bot;
        if (threadId)
          try {
            await deps.toThread(threadId, answerForThread(me ? botName(me) : botId, h, answer));
          } catch (error) {
            return `Couldn't reach the ${h.thread.project} thread: ${error instanceof Error ? error.message : error}. Try again in a minute.`;
          }
        log.append({ type: "handoff.answered", handoffId: h.id, text: answer });
        return `Sent to the ${h.thread.project} thread.`;
      }
      log.append({ type: "handoff.answered", handoffId: h.id, text: answer });
      tell(h.from, `[${botId}] Answer to your handoff ${h.id} ("${h.task.slice(0, 120)}"):\n${answer}`, {
        type: "handoff",
        fromBotId: botId,
      });
      return `Sent to ${h.from}.`;
    },
  });

  return [askBot, replyBot];
}
