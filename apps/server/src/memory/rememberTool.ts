import { randomBytes } from "node:crypto";
import { CardDate } from "@chitti/core/protocol";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { remember } from "./botMemory.logic.ts";

export function rememberTool(log: EventLog) {
  return defineTool({
    name: "remember",
    managerOnly: true,
    loaded: true,
    description:
      "Save one short fact for later days, correct one, or forget one. You see your memory from the next session on. To change or forget it sooner, use the id this returns or the one search shows. Ids are for you, never for him.",
    input: z.object({
      text: z.string().max(400).optional().describe("One short sentence. Leave out to only forget."),
      source: z.enum(["he said", "my work", "document"]).optional(),
      quote: z
        .string()
        .max(400)
        .optional()
        .describe("His exact words, when he said it: three or more in a row, or his whole message if shorter"),
      from: z.string().max(80).optional().describe("The site or document, if any"),
      until: CardDate.optional().describe("Last day it's true, for something temporary"),
      shared: z.boolean().optional().describe("Every bot needs it: his name, time zone, which email is for what"),
      replaces: z.array(z.string()).max(10).optional().describe("Memory ids this replaces or forgets"),
    }),
    async run(fact, { botId }) {
      const { events, reply } = remember(log.state(), botId, fact, randomBytes(3).toString("hex"));
      log.append(...events);
      return reply;
    },
  });
}
