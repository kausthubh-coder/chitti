import { asksForTypedAnswer } from "@chitti/core/cards.logic";
import { startedByHim } from "@chitti/core/origin.logic";
import { type AppState, CHAT_ORIGIN, type Command, type RunOrigin } from "@chitti/core/protocol";

type Policy = "free" | "approval" | { refuse: string };

const approval = () => "approval" as const;
const privateDevice = () => ({ refuse: "Only Kausthubh can change which devices are registered." });
const privateScreen = () => ({ refuse: "Only Kausthubh can take or give back his screen." });

const changesOwnJob = (patch: object, botId: string, caller: string) =>
  botId === caller && Object.keys(patch).join() === "job";

function routinePolicy(owner: string | undefined, botId: string): Policy {
  if (!owner) return { refuse: "That routine is gone." };
  return owner === botId ? "free" : "approval";
}

const policies: {
  [T in Command["type"]]: (
    command: Extract<Command, { type: T }>,
    state: AppState,
    botId: string,
    origin: RunOrigin,
  ) => Policy;
} = {
  "assist.context": () => ({ refuse: "Only the Android assistant can share screen context." }),
  "plugin.set": approval,
  "bot.primary": () => ({ refuse: "Only Kausthubh can choose the primary bot." }),
  "bot.pin": () => ({ refuse: "Only Kausthubh can pin a chat." }),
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
  "bot.update": ({ botId, patch }, _, caller, origin) =>
    patch.screenAccess
      ? { refuse: "Only Kausthubh can set screen access." }
      : patch.handoffFrom !== undefined
        ? { refuse: "Only Kausthubh can change which bots can contact a bot." }
        : patch.models !== undefined
          ? { refuse: "Only Kausthubh can change model settings." }
          : patch.paused === true && botId === caller
            ? { refuse: "Ask another bot to pause you so it can resume you later." }
            : changesOwnJob(patch, botId, caller) && startedByHim(origin)
              ? "free"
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
  "chat.reset": () => ({ refuse: "Only Kausthubh can start your conversation over." }),
  "turn.stop": ({ botId }, state) =>
    Object.values(state.takeOvers).some(
      (takeOver) => takeOver.botIds.includes(botId) || takeOver.cards.some((id) => state.cards[id]?.botId === botId),
    )
      ? privateScreen()
      : "approval",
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

export function commandPolicy<C extends Command>(
  command: C,
  state: AppState,
  botId: string,
  origin: RunOrigin = CHAT_ORIGIN,
): Policy {
  const policy = policies[command.type] as (command: C, state: AppState, botId: string, origin: RunOrigin) => Policy;
  return policy(command, state, botId, origin);
}
