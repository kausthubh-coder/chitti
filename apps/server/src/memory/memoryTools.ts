import { TEAM } from "@chitti/core/protocol";
import { z } from "zod";
import { decide } from "../commands/commands.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { factLine, isDuplicate, recall, sensitiveFact } from "./memory.logic.ts";

const Scope = z
  .enum(["global", "bot"])
  .describe(
    "global: true for every bot, about Kausthubh himself (name, timezone, how he likes answers, money rules). bot: only your job (courses, projects, accounts, how a site works).",
  );

export function memoryTools(log: EventLog, newId: () => string) {
  const changeable = (factId: string, botId: string) => {
    const fact = log.state().facts[factId];
    if (!fact || (fact.scope !== TEAM && fact.scope !== botId))
      return "No such fact in global memory or yours. Facts from bots you read from are read-only.";
    if (fact.pinned) return "That fact is pinned by Kausthubh. Ask him before changing it.";
    return null;
  };

  const remember = defineTool({
    name: "remember",
    description:
      "Save one durable fact, one sentence, with where it came from. Use it when he states a preference or rule, or you learn something you'll need next time. Pick scope global only when every bot should know it; otherwise bot. Never save passwords, codes or card numbers.",
    input: z.object({
      fact: z.string().trim().min(3).max(300),
      source: z
        .string()
        .trim()
        .min(1)
        .max(60)
        .describe("Where it came from: 'he said it', 'learned from the chat', or the site or app, e.g. 'Moodle'"),
      scope: Scope,
    }),
    async run({ fact, source, scope }, { botId }) {
      if (sensitiveFact(fact)) return "Not saved: facts can't hold codes, passwords or card numbers.";
      const target = scope === "global" ? TEAM : botId;
      if (isDuplicate(log.state(), target, fact)) return "Already remembered.";
      const id = newId();
      log.append({
        type: "fact.added",
        fact: { id, scope: target, text: fact, source, at: Date.now(), pinned: false },
      });
      return `Saved [${id}] ${scope === "global" ? "for every bot" : "in your memory"}.`;
    },
  });

  const recallTool = defineTool({
    name: "recall",
    description:
      "Search global memory, your own and the bots you read from, best match first. Each result has its id, scope, source and date; use the id with update_memory or forget.",
    input: z.object({ query: z.string().min(1).max(200) }),
    async run({ query }, { botId }) {
      const found = recall(log.state(), botId, query);
      return found.length ? found.map(factLine).join("\n") : "Nothing remembered about that.";
    },
  });

  const update = defineTool({
    name: "update_memory",
    description:
      "Correct a fact that is out of date, by its id from recall or your memory. Works on global facts and your own; pass scope to move it. The old version stays in Chitti's history.",
    input: z.object({
      factId: z.string(),
      fact: z.string().trim().min(3).max(300),
      source: z.string().trim().min(1).max(60).describe("Where the correction came from"),
      scope: Scope.optional(),
    }),
    async run({ factId, fact, source, scope }, { botId }) {
      const refused = changeable(factId, botId);
      if (refused) return refused;
      log.append(
        ...decide(
          log.state(),
          {
            type: "fact.update",
            factId,
            patch: { text: fact, source, ...(scope ? { scope: scope === "global" ? TEAM : botId } : {}) },
          },
          Date.now(),
          newId,
        ),
      );
      return `Updated [${factId}].`;
    },
  });

  const forget = defineTool({
    name: "forget",
    description:
      "Remove a fact that is wrong or no longer true, by its id. Works on global facts and your own. The old version stays in Chitti's history.",
    input: z.object({ factId: z.string() }),
    async run({ factId }, { botId }) {
      const refused = changeable(factId, botId);
      if (refused) return refused;
      log.append(...decide(log.state(), { type: "fact.remove", factId }, Date.now(), newId));
      return `Forgot [${factId}].`;
    },
  });

  return [remember, recallTool, update, forget];
}
