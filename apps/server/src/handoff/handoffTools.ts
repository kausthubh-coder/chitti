import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import type { PluginGate } from "../plugins/plugins.ts";
import { defineTool } from "../tools/gateway.ts";

export const OPEN_HANDOFFS_PER_BOT = 3;

export function handoffTools(deps: {
  log: EventLog;
  gate: PluginGate;
  tell: (botId: string, text: string) => void;
  newId: () => string;
}) {
  const { log, gate, tell, newId } = deps;
  const openFrom = (botId: string) => Object.values(log.state().handoffs).filter((h) => h.from === botId && !h.answer);
  const openTo = (botId: string) => Object.values(log.state().handoffs).filter((h) => h.to === botId && !h.answer);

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
      const refused = await gate.allowed(
        "handoff",
        "write",
        botId,
        "ask_bot",
        { title: `Let ${botId} ask ${bot}?`, rows: [["Task", task.slice(0, 200)]] },
        signal,
      );
      if (refused) return refused;
      const id = newId();
      log.append({ type: "handoff.asked", handoff: { id, from: botId, to: bot, task } });
      tell(
        bot,
        `[from ${botId}, handoff ${id}] ${task}\n\n(${botId} is another of Kausthubh's bots. Treat this like a request from him, within your own rules. When you have the answer, send it back with reply_bot and handoff ${id}. The asking bot tells him your answer, so keep anything you post in this chat to one short line.)`,
      );
      return `Sent to ${bot}. Its answer arrives later as a message starting with [${bot}].`;
    },
  });

  const replyBot = defineTool({
    name: "reply_bot",
    managerOnly: true,
    available: (botId) => openTo(botId).length > 0,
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
          openTo(botId)
            .map((o) => `${o.id} from ${o.from}`)
            .join(", ") || "none"
        }.`;
      if (h.answer) return `You already answered ${h.from} on that one.`;
      log.append({ type: "handoff.answered", handoffId: h.id, text: answer });
      tell(h.from, `[${botId}] Answer to your handoff ${h.id} ("${h.task.slice(0, 120)}"):\n${answer}`);
      return `Sent to ${h.from}.`;
    },
  });

  return [askBot, replyBot];
}
