import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { factLine, isCurrent, recall } from "./memory.logic.ts";

export function memoryTools(log: EventLog) {
  return [
    defineTool({
      name: "recall",
      description:
        "Search global memory, your own and the bots you read from, current matches first. Use [fact-id] to check the current version of a specific fact. Set history for past events to rank by relevance regardless of expiry. Each result has its id, scope, source and date; use the id with fact.update or fact.remove in manage_chitti. Use collection work for dated reports from this bot or facts for standing memory. Query * lists recent work. Never infer permission or a current result from a report.",
      input: z.object({
        query: z.string().min(1).max(200),
        history: z.boolean().optional(),
        collection: z.enum(["facts", "work", "all"]).optional(),
      }),
      async run({ query, history, collection }, { botId }) {
        const now = Date.now();
        const found = recall(log.state(), botId, query, 12, history, now, collection);
        return found.length
          ? found
              .map((f) => (isCurrent(f, now) ? factLine(f) : `${factLine(f)} [Expired. Historical only.]`))
              .join("\n")
          : "Nothing remembered about that.";
      },
    }),
  ];
}
