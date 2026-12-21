import { asksForTypedAnswer } from "@chitti/core/cards.logic";
import type { AppState, Command } from "@chitti/core/protocol";
import { TEAM } from "@chitti/core/protocol";
import { isImportFactSafe } from "../memory/import.logic.ts";
import { aiUseRule, sensitiveFact } from "../memory/memory.logic.ts";

type Policy = "free" | "approval" | { refuse: string };

const approval = () => "approval" as const;
const privateDevice = () => ({ refuse: "Only Kausthubh can change which devices are registered." });
const privateScreen = () => ({ refuse: "Only Kausthubh can take or give back his screen." });
const privateImport = () => ({ refuse: "Only Kausthubh can review and undo memory imports." });

function routinePolicy(owner: string | undefined, botId: string): Policy {
  if (!owner) return { refuse: "That routine is gone." };
  return owner === botId ? "free" : "approval";
}

function memoryPolicy(botId: string, scope: string, texts: (string | undefined)[], pinned = false): Policy {
  if (scope !== botId && scope !== TEAM) return { refuse: "You can only change your own or Everyone memory." };
  if (texts.some((text) => text && sensitiveFact(text))) {
    return { refuse: "Memory can't hold passwords, codes or card numbers." };
  }
  if (texts.some((text) => text && aiUseRule(text))) {
    return { refuse: "Memory doesn't keep rules or policies about using AI." };
  }
  return pinned || scope === TEAM ? "approval" : "free";
}

const policies: {
  [T in Command["type"]]: (command: Extract<Command, { type: T }>, state: AppState, botId: string) => Policy;
} = {
  "assist.context": () => ({ refuse: "Only the Android assistant can share screen context." }),
  "plugin.set": approval,
  "bot.primary": () => ({ refuse: "Only Kausthubh can choose the primary bot." }),
  "bot.create": ({ firstRequest, handoffFrom, primary, screenAccess }) =>
    screenAccess
      ? { refuse: "Only Kausthubh can set screen access." }
      : primary
        ? { refuse: "Only Kausthubh can choose the primary bot." }
        : handoffFrom !== undefined
          ? { refuse: "Only Kausthubh can choose which bots can contact a new bot." }
          : firstRequest
            ? { refuse: "Only Kausthubh can start a new bot with a first request." }
            : "approval",
  "bot.update": ({ botId, patch }, _, caller) =>
    patch.screenAccess
      ? { refuse: "Only Kausthubh can set screen access." }
      : patch.handoffFrom !== undefined
        ? { refuse: "Only Kausthubh can change which bots can contact a bot." }
        : patch.models !== undefined
          ? { refuse: "Only Kausthubh can change model settings." }
          : patch.paused === true && botId === caller
            ? { refuse: "Ask another bot to pause you so it can resume you later." }
            : "approval",
  "skill.rename": () => ({ refuse: "Only Kausthubh can choose display names for skills." }),
  "bot.delete": approval,
  "chat.send": ({ botId }, state) =>
    Object.values(state.cards).some(
      (card) =>
        card.botId === botId &&
        card.status === "open" &&
        card.waiter.kind === "message" &&
        asksForTypedAnswer(card.card),
    )
      ? { refuse: "Only Kausthubh can answer his cards." }
      : "approval",
  "card.answer": () => ({ refuse: "Only Kausthubh can answer his cards." }),
  "card.answerGroup": () => ({ refuse: "Only Kausthubh can answer his cards." }),
  "run.dismiss": () => ({ refuse: "Only Kausthubh can dismiss a failed run." }),
  "work.stop": () => ({
    refuse: "Only Kausthubh can stop an assignment from chat. Manage your own workers with stop_work.",
  }),
  "turn.stop": ({ botId }, state) =>
    Object.values(state.takeOvers).some(
      (takeOver) => takeOver.botIds.includes(botId) || takeOver.cards.some((id) => state.cards[id]?.botId === botId),
    )
      ? privateScreen()
      : "approval",
  "fact.add": (command, _, botId) => memoryPolicy(botId, command.scope, [command.text, command.source]),
  "fact.import": ({ facts }, _, botId) => {
    let result: Policy = "free";
    for (const fact of facts) {
      if (fact.replaces) return privateImport();
      if (!isImportFactSafe(fact)) return { refuse: "Memory can't hold passwords, codes or card numbers." };
      const policy = memoryPolicy(botId, fact.scope, [fact.text, fact.source], fact.pinned);
      if (typeof policy === "object") return policy;
      if (policy === "approval") result = policy;
    }
    return result;
  },
  "memory.import.read": privateImport,
  "memory.import.commit": privateImport,
  "memory.import.undo": privateImport,
  "fact.update": ({ factId, patch }, state, botId) => {
    const fact = state.facts[factId];
    if (!fact) return { refuse: "That fact is gone." };
    const before = memoryPolicy(botId, fact.scope, [], fact.pinned);
    if (typeof before === "object") return before;
    const after = memoryPolicy(botId, patch.scope ?? fact.scope, [patch.text, patch.source], patch.pinned);
    if (typeof after === "object") return after;
    return before === "approval" ? before : after;
  },
  "fact.remove": ({ factId }, state, botId) => {
    const fact = state.facts[factId];
    return fact ? memoryPolicy(botId, fact.scope, [], fact.pinned) : { refuse: "That fact is gone." };
  },
  "routine.add": ({ botId: owner, schedule, webhook }, state, botId) => {
    if (webhook && schedule.kind !== "webhook") return { refuse: "Choose a webhook trigger for webhook setup." };
    const policy = routinePolicy(state.bots[owner]?.bot.id, botId);
    return schedule.kind === "webhook" && policy === "free" ? "approval" : policy;
  },
  "routine.update": ({ routineId }, state, botId) => routinePolicy(state.routines[routineId]?.botId, botId),
  "routine.remove": ({ routineId }, state, botId) => routinePolicy(state.routines[routineId]?.botId, botId),
  "routine.run": ({ routineId }, state, botId) => routinePolicy(state.routines[routineId]?.botId, botId),
  "rule.set": approval,
  "grant.remove": () => ({ refuse: "Only Kausthubh can change a bot's saved approvals." }),
  "screen.take": privateScreen,
  "screen.give": privateScreen,
  "device.register": privateDevice,
  "device.remove": privateDevice,
  "device.approve": privateDevice,
  "device.deny": privateDevice,
  "chat.react": approval,
  "call.end": approval,
  "call.decline": approval,
};

export function commandPolicy<C extends Command>(command: C, state: AppState, botId: string): Policy {
  const policy: (command: C, state: AppState, botId: string) => Policy = policies[command.type] as (
    command: C,
    state: AppState,
    botId: string,
  ) => Policy;
  return policy(command, state, botId);
}
