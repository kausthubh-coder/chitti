import { expect, test } from "bun:test";
import { Command, TEAM } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { commandPolicy } from "./managerPolicy.logic.ts";

const schedule = { kind: "weekly", time: "07:00", days: [1] } as const;
const state = applyEvent(emptyState(), {
  type: "bot.created",
  seq: 1,
  at: 0,
  bot: { id: "manager", about: "", color: "blue", blob: 0, apps: [], task: "", skills: [], createdAt: 0 },
});
state.bots.other = { ...state.bots.manager!, bot: { ...state.bots.manager!.bot, id: "other" } };
state.facts.mine = { id: "mine", scope: "manager", text: "Fact", source: "Chat", at: 0, pinned: false };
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

type Examples = {
  [T in Command["type"]]: [Extract<Command, { type: T }>, "free" | "approval" | "refused"];
};
const examples: Examples = {
  "assist.context": [{ type: "assist.context", context: null }, "refused"],
  "plugin.set": [{ type: "plugin.set", plugin: "cto", on: true }, "approval"],
  "bot.primary": [{ type: "bot.primary", botId: "other", createdSeq: 1, previous: null }, "refused"],
  "bot.create": [{ type: "bot.create", id: "next", about: "", apps: [] }, "approval"],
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
  "work.stop": [{ type: "work.stop", botId: "desk", workId: "assignment", revision: 0 }, "refused"],
  "turn.stop": [{ type: "turn.stop", botId: "other" }, "approval"],
  "run.dismiss": [{ type: "run.dismiss", runId: "failed-run" }, "refused"],
  "fact.add": [{ type: "fact.add", scope: "manager", text: "Fact" }, "free"],
  "fact.import": [{ type: "fact.import", facts: [state.facts.mine!] }, "free"],
  "memory.import.read": [{ type: "memory.import.read", kind: "text", text: "Prefers tea." }, "refused"],
  "memory.import.commit": [{ type: "memory.import.commit", importId: "draft" }, "refused"],
  "memory.import.undo": [{ type: "memory.import.undo", importId: "draft" }, "refused"],
  "fact.update": [{ type: "fact.update", factId: "mine", patch: { text: "New" } }, "free"],
  "fact.remove": [{ type: "fact.remove", factId: "mine" }, "free"],
  "routine.add": [
    { type: "routine.add", botId: "manager", title: "A", prompt: "B", schedule: { ...schedule, days: [1] } },
    "free",
  ],
  "routine.update": [{ type: "routine.update", routineId: "mine", patch: { enabled: false } }, "free"],
  "routine.remove": [{ type: "routine.remove", routineId: "mine" }, "free"],
  "routine.run": [{ type: "routine.run", routineId: "mine" }, "free"],
  "rule.set": [{ type: "rule.set", app: "plugin.cto", group: "write", action: "never" }, "approval"],
  "grant.remove": [
    { type: "grant.remove", botId: "other", grantId: "00000000-0000-4000-8000-000000000000" },
    "refused",
  ],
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

test("another bot's routines and shared or pinned memory require approval", () => {
  for (const command of [
    { ...examples["routine.add"][0], botId: "other" },
    { ...examples["routine.update"][0], routineId: "other" },
    { ...examples["routine.remove"][0], routineId: "other" },
    { ...examples["routine.run"][0], routineId: "other" },
    { ...examples["fact.add"][0], scope: TEAM },
    { ...examples["fact.update"][0], patch: { pinned: true } },
    { ...examples["fact.update"][0], patch: { scope: TEAM } },
  ] satisfies Command[])
    expect(commandPolicy(command, state, "manager")).toBe("approval");
  expect(commandPolicy({ ...examples["fact.add"][0], scope: "other" }, state, "manager")).toEqual({
    refuse: "You can only change your own or Everyone memory.",
  });
});

test("a manager cannot give a new bot its first request on the user's behalf", () => {
  expect(
    commandPolicy({ type: "bot.create", id: "jobs", about: "", apps: [], firstRequest: "Send mail" }, state, "manager"),
  ).toEqual({ refuse: "Only Kausthubh can start a new bot with a first request." });
});

test("no manager can install itself or another bot as primary", () => {
  expect(
    commandPolicy({ type: "bot.create", id: "next", about: "", apps: [], primary: true }, state, "manager"),
  ).toMatchObject({ refuse: expect.stringContaining("primary") });
});
