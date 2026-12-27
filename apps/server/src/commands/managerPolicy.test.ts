import { expect, test } from "bun:test";
import { Command } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { appDraft } from "@chitti/core/testRules";
import { commandPolicy } from "./managerPolicy.logic.ts";

const schedule = { kind: "weekly", time: "07:00", days: [1] } as const;
const state = applyEvent(emptyState(), {
  type: "bot.created",
  seq: 1,
  at: 0,
  bot: { id: "manager", job: "", color: "blue", blob: 0, apps: [], task: "", skills: [], createdAt: 0 },
});
state.bots.other = { ...state.bots.manager!, bot: { ...state.bots.manager!.bot, id: "other" } };
state.routines.mine = {
  id: "mine",
  botId: "manager",
  title: "Sweep",
  prompt: "Sweep",
  schedule: { ...schedule, days: [1] },
  createdAt: 0,
  lastRunAt: null,
  enabled: true,
};
state.routines.other = { ...state.routines.mine, id: "other", botId: "other" };
state.pages = {
  mine: { id: "mine", botId: "manager", title: "Mine", file: "pages/mine.html", version: 1, updatedAt: 0 },
};

type Examples = {
  [T in Command["type"]]: [Extract<Command, { type: T }>, "free" | "approval" | "refused"];
};
const examples: Examples = {
  "assist.context": [{ type: "assist.context", context: null }, "refused"],
  "account.name": [{ type: "account.name", app: "gmail", account: "school", label: "School" }, "approval"],
  "plugin.set": [{ type: "plugin.set", plugin: "cto", on: true }, "approval"],
  "plugin.give": [{ type: "plugin.give", plugin: "cto", botId: "other" }, "refused"],
  "notifications.set": [{ type: "notifications.set", on: false }, "refused"],
  "models.set": [{ type: "models.set", models: { manager: "astra" } }, "refused"],
  "bot.pin": [{ type: "bot.pin", botId: "other", pinned: true }, "refused"],
  "bot.create": [{ type: "bot.create", id: "next", job: "", apps: [] }, "approval"],
  "bot.update": [{ type: "bot.update", botId: "other", patch: { paused: true } }, "approval"],
  "skill.rename": [
    { type: "skill.rename", botId: "other", createdAt: 7, name: "notes", expected: null, title: "Class notes" },
    "refused",
  ],
  "bot.delete": [{ type: "bot.delete", botId: "manager" }, "approval"],
  "chat.send": [{ type: "chat.send", botId: "other", text: "test" }, "approval"],
  "card.answer": [{ type: "card.answer", botId: "manager", itemId: "card", answer: { type: "approve" } }, "refused"],
  "card.answerGroup": [
    { type: "card.answerGroup", botId: "manager", key: "k", itemIds: ["a", "b"], answer: "approve" },
    "refused",
  ],
  "card.editing": [{ type: "card.editing", botId: "manager", itemId: "card", on: true }, "refused"],
  "card.always": [{ type: "card.always", botId: "manager", itemId: "card" }, "refused"],
  "work.stop": [{ type: "work.stop", botId: "desk", workId: "assignment", revision: 0 }, "refused"],
  "chat.reset": [{ type: "chat.reset", botId: "manager" }, "refused"],
  "turn.stop": [{ type: "turn.stop", botId: "other" }, "approval"],
  "run.dismiss": [{ type: "run.dismiss", runId: "failed-run" }, "refused"],
  "routine.add": [
    { type: "routine.add", botId: "manager", title: "A", prompt: "B", schedule: { ...schedule, days: [1] } },
    "free",
  ],
  "routine.update": [{ type: "routine.update", routineId: "mine", patch: { enabled: false } }, "free"],
  "routine.remove": [{ type: "routine.remove", routineId: "mine" }, "free"],
  "page.remove": [{ type: "page.remove", pageId: "mine" }, "free"],
  "page.unshare": [{ type: "page.unshare", pageId: "mine" }, "free"],
  "routine.run": [{ type: "routine.run", routineId: "mine" }, "free"],
  "rule.save": [{ type: "rule.save", draft: appDraft("plugin.cto", "edit", "never") }, "refused"],
  "rule.remove": [{ type: "rule.remove", ruleId: "saved" }, "refused"],
  "rule.undo": [{ type: "rule.undo", botId: "manager", itemId: "line" }, "refused"],
  "login.access": [{ type: "login.access", botId: "manager", login: "campus", access: "allow" }, "refused"],
  "site.signIn": [{ type: "site.signIn", site: "bank.example", on: true }, "refused"],
  "screen.take": [{ type: "screen.take", botId: "manager", itemId: null }, "refused"],
  "screen.give": [{ type: "screen.give", heldMs: 0, cancel: false }, "refused"],
  "device.register": [
    { type: "device.register", device: { id: "new-phone", name: "Phone", platform: "android", pushToken: null } },
    "refused",
  ],
  "device.remove": [{ type: "device.remove", deviceId: "existing-device" }, "refused"],
  "device.approve": [{ type: "device.approve", requestId: "11111111-1111-4111-8111-111111111111" }, "refused"],
  "device.deny": [{ type: "device.deny", requestId: "11111111-1111-4111-8111-111111111111" }, "refused"],
  "chat.react": [{ type: "chat.react", botId: "other", itemId: "message", emoji: "👍" }, "approval"],
  "chat.read": [{ type: "chat.read", botId: "other", readAt: 1 }, "refused"],
  "call.end": [{ type: "call.end", botId: "other", callId: "call" }, "approval"],
  "call.decline": [{ type: "call.decline", botId: "other", callId: "call" }, "approval"],
};

test("every client command has an explicit manager policy", () => {
  const types = Command.options.map((option) => option.shape.type.value).sort();
  expect(Object.keys(examples).sort()).toEqual(types);
  for (const type of types) {
    const [command, expected] = examples[type];
    const policy = commandPolicy(Command.parse(command), state, "manager");
    expect({ type, policy: typeof policy === "object" ? "refused" : policy }).toEqual({ type, policy: expected });
  }
});

test("another bot's routines require approval", () => {
  for (const command of [
    { ...examples["routine.add"][0], botId: "other" },
    { ...examples["routine.update"][0], routineId: "other" },
    { ...examples["routine.remove"][0], routineId: "other" },
    { ...examples["routine.run"][0], routineId: "other" },
  ] satisfies Command[])
    expect(commandPolicy(command, state, "manager")).toBe("approval");
});

test("a bot changing its own job waits on his card, like any other bot setting", () => {
  const job = { type: "bot.update", botId: "manager", patch: { job: "Track flights." } } as const;
  expect(commandPolicy(job, state, "manager")).toBe("approval");
});

test("a manager cannot give a new bot its first request on the user's behalf", () => {
  expect(
    commandPolicy({ type: "bot.create", id: "jobs", job: "", apps: [], firstRequest: "Send mail" }, state, "manager"),
  ).toEqual({ refuse: "Only Kausthubh can start a new bot with a first request." });
});
