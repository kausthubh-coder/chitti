import { expect, test } from "bun:test";
import { lastAnswer, modelOptions, modelsFor, modelWord, ownModels } from "./modelSettings.logic.ts";
import type { AppState, Bot, ChittiEvent, EventBody, ModelSettings } from "./protocol.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const bot = (id: string, models?: ModelSettings): Bot => ({
  id,
  job: "",
  color: "blue",
  blob: 0,
  apps: [],
  task: "",
  skills: [],
  createdAt: 0,
  ...(models ? { models } : {}),
});

const replay = (...events: EventBody[]): AppState =>
  events.reduce((state, event, i) => applyEvent(state, { ...event, seq: i + 1, at: i } as ChittiEvent), emptyState());

const rows = (models?: ModelSettings, everyBot?: ModelSettings) =>
  modelOptions(models, everyBot).groups.flatMap(({ choices }) => choices);

test("each setting comes from the bot, then from the choice for every bot, then stays open", () => {
  const state = replay(
    { type: "bot.created", bot: bot("inbox") },
    { type: "bot.created", bot: bot("cto", { manager: "opus", helpers: "astra" }) },
    { type: "models.set", models: { manager: "astra", effort: "low" } },
  );
  expect(modelsFor(state, "inbox")).toEqual({ manager: "astra", effort: "low" });
  expect(modelsFor(state, "cto")).toEqual({ manager: "opus", effort: "low", helpers: "astra" });
  expect(modelsFor(replay({ type: "bot.created", bot: bot("inbox") }), "inbox")).toEqual({});
});

test("every row says Automatic until he chooses, and what every bot uses shows under it", () => {
  const word = (models?: ModelSettings, everyBot?: ModelSettings) =>
    rows(models, everyBot).map(({ label, sub, options, value }) => [
      label,
      options.find((option) => option.value === value)?.label,
      sub,
    ]);
  expect(word()).toEqual([
    ["Answers you", "Automatic", undefined],
    ["Thinks for", "Automatic", undefined],
    ["Helpers", "Automatic", undefined],
    ["Coding", "Automatic", "Threads in T3 Code"],
  ]);
  expect(word({ effort: "xhigh" }, { manager: "astra", effort: "low", engineering: "opus" })).toEqual([
    ["Answers you", "Automatic", "Astra for every bot"],
    ["Thinks for", "Extra high", undefined],
    ["Helpers", "Automatic", undefined],
    ["Coding", "Automatic", "Opus for every bot"],
  ]);
  const [manager] = rows({ manager: "opus", effort: "high" });
  expect(manager!.change("")).toEqual({ effort: "high" });
  expect(manager!.change("astra")).toEqual({ manager: "astra", effort: "high" });
});

test("a choice reads as one word on its row and in full in the list of bots with their own", () => {
  expect([undefined, {}, { manager: "opus" }, { effort: "high" }].map((m) => modelWord(m as ModelSettings))).toEqual([
    "Automatic",
    "Automatic",
    "Opus",
    "Your choice",
  ]);
  expect(ownModels(bot("inbox"))).toBeNull();
  expect(ownModels(bot("inbox", {}))).toBeNull();
  expect(ownModels(bot("cto", { manager: "astra", effort: "xhigh", helpers: "sol", engineering: "opus" }))).toBe(
    "Astra answers · Extra high thinking · Sol helpers · Opus coding",
  );
});

test("the page says which model the last turn ran on, and on which login", () => {
  const created: EventBody = { type: "bot.created", bot: bot("inbox") };
  const started: EventBody = { type: "turn.started", botId: "inbox", turnId: "t", harness: "claude" };
  const ended: EventBody = { type: "turn.ended", botId: "inbox", turnId: "t", status: "completed" };
  const second = { id: "codex-2", harness: "codex", name: "School plan", folder: null } as const;
  expect(lastAnswer(replay(created), "inbox")).toBeNull();
  expect(lastAnswer(replay(created, started), "inbox")).toBe("Using Opus now, on Claude.");
  expect(lastAnswer(replay(created, started, ended), "inbox")).toBe("Opus answered last, on Claude.");
  const onSecond: EventBody = { ...started, harness: "codex", subscription: "codex-2" };
  const listed: EventBody = { type: "subscriptions.changed", subscriptions: [second] };
  expect(lastAnswer(replay(created, listed, onSecond, ended), "inbox")).toBe("Astra answered last, on School plan.");
  expect(lastAnswer(replay(created, onSecond, ended), "inbox")).toBe("Astra answered last.");
});
