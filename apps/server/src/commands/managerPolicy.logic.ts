import { asksForTypedAnswer } from "@chitti/core/cards.logic";
import type { AppState, Command } from "@chitti/core/protocol";

type Policy = "free" | "approval" | { refuse: string };

const approval = () => "approval" as const;
const privateDevice = () => ({ refuse: "Only Kausthubh can change which devices are registered." });
const viaChangeRule = () => ({ refuse: "Use change_rule to change what bots do without asking." });
const privateScreen = () => ({ refuse: "Only Kausthubh can take or give back his screen." });

function routinePolicy(owner: string | undefined, botId: string): Policy {
  if (!owner) return { refuse: "That routine is gone." };
  return owner === botId ? "free" : "approval";
}

function ownPage(owner: string | undefined, botId: string): Policy {
  if (!owner) return { refuse: "That page is gone." };
  return owner === botId ? "free" : { refuse: "Only its own bot or Kausthubh can change a page." };
}

const policies: {
  [T in Command["type"]]: (command: Extract<Command, { type: T }>, state: AppState, botId: string) => Policy;
} = {
  "assist.context": () => ({ refuse: "Only the Android assistant can share screen context." }),
  "account.name": approval,
  "plugin.set": approval,
  "plugin.give": () => ({ refuse: "Only Kausthubh can give a bot a plugin that is off." }),
  "notifications.set": () => ({ refuse: "Only Kausthubh can turn notifications on or off." }),
  "models.set": () => ({ refuse: "Only Kausthubh can change model settings." }),
  "bot.pin": () => ({ refuse: "Only Kausthubh can pin a chat." }),
  "bot.create": ({ firstRequest, greet, handoffFrom, screenAccess }) =>
    screenAccess
      ? { refuse: "Only Kausthubh can set screen access." }
      : handoffFrom !== undefined
        ? { refuse: "Only Kausthubh can choose which bots can contact a new bot." }
        : firstRequest || greet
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
  "card.editing": () => ({ refuse: "Only Kausthubh can edit an email on his card." }),
  "card.always": () => ({ refuse: "Only Kausthubh can always allow something." }),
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
  "page.remove": ({ pageId }, state, botId) => ownPage(state.pages?.[pageId]?.botId, botId),
  "page.unshare": ({ pageId }, state, botId) => ownPage(state.pages?.[pageId]?.botId, botId),
  "rule.save": viaChangeRule,
  "rule.remove": viaChangeRule,
  "rule.undo": () => ({ refuse: "Only Kausthubh can undo a rule." }),
  "login.access": ({ access }) =>
    access === "allow" ? { refuse: "Only Kausthubh can let a bot use a saved login without asking." } : "approval",
  "site.signIn": ({ on }) => (on ? { refuse: "Only Kausthubh can turn sign-in back on for a site." } : "approval"),
  "screen.take": privateScreen,
  "screen.give": privateScreen,
  "device.register": privateDevice,
  "device.remove": privateDevice,
  "device.approve": privateDevice,
  "device.deny": privateDevice,
  "chat.react": approval,
  "chat.read": () => ({ refuse: "Only Kausthubh can mark a chat as read." }),
  "call.end": approval,
  "call.decline": approval,
};

export function commandPolicy<C extends Command>(command: C, state: AppState, botId: string): Policy {
  const policy = policies[command.type] as (command: C, state: AppState, botId: string) => Policy;
  return policy(command, state, botId);
}
