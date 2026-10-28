import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { HISTORY_EVENTS, historyEntries, historyPage } from "./history.logic.ts";

export type WorkDesk = {
  work(botId: string, task: string): Promise<string>;
  stopWork(botId: string): string;
};

export function botTools(log: EventLog, desk: WorkDesk) {
  const chatHistory = defineTool({
    name: "chat_history",
    description:
      "Read older messages in this chat: search by words, or page back from a message id or a date. Each line starts with the message id in brackets, so you can refer or reply to it. Use it when he mentions something you no longer have in front of you.",
    input: z.object({
      query: z.string().max(200).optional().describe("Words that must all appear, e.g. 'cloudflare renewal'"),
      before: z
        .string()
        .max(64)
        .optional()
        .describe("A message id from an earlier result, or a date like 2026-10-20, to page further back"),
      limit: z.number().int().min(1).max(50).optional().describe("How many messages, newest last (default 20)"),
    }),
    async run(args, { botId }) {
      return historyPage(historyEntries(log.ofTypes([...HISTORY_EVENTS], 0), botId), args);
    },
  });

  const work = defineTool({
    name: "work",
    managerOnly: true,
    description:
      "Hand a task to Sol, your worker. Sol has this bot's folder, Chitti's Chrome, the chitti tools and the bot's skills. It returns right away; Sol's report arrives later as a message starting with [Sol]. If Sol is already working, this passes the text to it as an update instead.",
    input: z.object({
      task: z
        .string()
        .min(3)
        .max(8000)
        .describe(
          "A brief like you'd give a coworker: what's wanted, what you already know, what done looks like, and what needs his approval first",
        ),
    }),
    async run({ task }, { botId }) {
      return desk.work(botId, task);
    },
  });

  const stopWork = defineTool({
    name: "stop_work",
    managerOnly: true,
    description: "Stop what Sol is doing, e.g. when he changes his mind. Sol sends no report after this.",
    input: z.object({}),
    async run(_, { botId }) {
      return desk.stopWork(botId);
    },
  });

  return [chatHistory, work, stopWork];
}
