import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { factLine, recall } from "./memory.logic.ts";

export function memoryTools(log: EventLog) {
  return [
    defineTool({
      name: "recall",
      description:
        "Search global memory, your own and the bots you read from, best match first. Each result has its id, scope, source and date; use the id with fact.update or fact.remove in manage_chitti.",
      input: z.object({ query: z.string().min(1).max(200) }),
      async run({ query }, { botId }) {
        const found = recall(log.state(), botId, query);
        return found.length ? found.map(factLine).join("\n") : "Nothing remembered about that.";
      },
    }),
  ];
}
