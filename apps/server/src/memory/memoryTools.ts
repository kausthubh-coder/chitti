import { TEAM } from "@chitti/core/protocol";
import { z } from "zod";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { isDuplicate, recall } from "./memory.logic.ts";

export function memoryTools(log: EventLog, newId: () => string) {
  const remember = defineTool({
    name: "remember",
    description:
      "Save one durable fact about Kausthubh, his accounts or this job, with where it came from. Use it when he states a preference or rule, or you learn something you'll need next time. One fact per call, one sentence. Never save passwords, codes or card numbers.",
    input: z.object({
      fact: z.string().min(3).max(300),
      source: z
        .string()
        .max(60)
        .describe("Where it came from: 'he said it', 'learned from the chat', or the site or app, e.g. 'Moodle'"),
      everyone: z
        .boolean()
        .default(false)
        .describe("true if every bot should know it (his name, timezone, payment rules)"),
    }),
    async run({ fact, source, everyone }, { botId }) {
      const scope = everyone ? TEAM : botId;
      if (isDuplicate(log.state(), scope, fact)) return "Already remembered.";
      if (/\b\d{6}\b|\b\d{13,19}\b|password|passcode/i.test(fact))
        return "Not saved: facts can't hold codes, passwords or card numbers.";
      log.append({
        type: "fact.added",
        fact: {
          id: newId(),
          scope,
          text: fact.trim(),
          source: source.trim() || "learned from the chat",
          at: Date.now(),
          pinned: false,
        },
      });
      return everyone ? "Saved for every bot." : "Saved.";
    },
  });

  const recallTool = defineTool({
    name: "recall",
    description: "Search what you and the other bots remember about Kausthubh, by keywords.",
    input: z.object({ query: z.string().min(1).max(200) }),
    async run({ query }, { botId }) {
      const found = recall(log.state(), botId, query);
      if (!found.length) return "Nothing remembered about that.";
      return found.map((f) => `- ${f.text} (${f.source}, ${new Date(f.at).toISOString().slice(0, 10)})`).join("\n");
    },
  });

  return [remember, recallTool];
}
