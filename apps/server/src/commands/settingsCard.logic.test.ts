import { expect, test } from "bun:test";
import { cardFacts } from "@chitti/core/cardFacts.logic";
import type { AppState, Bot, Command } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { settingsCard } from "./settingsCard.logic.ts";

const bot = (id: string, more: Partial<Bot> = {}): Bot => ({
  id,
  color: "blue",
  blob: 0,
  job: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 1,
  ...more,
});
const stateWith = (...bots: Bot[]): AppState =>
  bots.reduce<AppState>(
    (state, each, at) => applyEvent(state, { type: "bot.created", bot: each, seq: at + 1, at: 1 }),
    {
      ...emptyState(),
    },
  );
const JOB = `Find people worth writing to.\n\n- Read what they made\n- **Never** send without asking\n\n${"Keep each note short and plain. ".repeat(40)}`;
const words = (command: Command, state: AppState) => {
  const card = settingsCard(command, state);
  const { shown, folded } = cardFacts({ type: "approval", action: "other", ...card }, state);
  return {
    title: card.title,
    goal: card.goal,
    confirm: card.confirm,
    facts: [...shown, ...folded].map(({ label, value }) => [label, value]),
  };
};

test("a long new job over an empty one is the text itself, with no row for the empty job", () => {
  const state = stateWith(bot("outreach", { name: "Outreach" }));
  const command: Command = { type: "bot.update", botId: "outreach", patch: { job: JOB } };
  expect(settingsCard(command, state)).toEqual({
    title: "Save this as Outreach’s job?",
    goal: "Outreach has no job yet.",
    rows: [["New job", JOB]],
    confirm: "Save",
    decline: "Don't",
  });
  expect(words(command, state).facts).toEqual([["New job", JOB.trim()]]);
});

test("a new job shows him the job it replaces, and the card itself never holds that text", () => {
  const state = stateWith(bot("outreach", { name: "Outreach", job: "Write to alumni." }));
  const command: Command = { type: "bot.update", botId: "outreach", patch: { job: JOB } };
  expect(words(command, state)).toEqual({
    title: "Save this as Outreach’s job?",
    goal: "It replaces the job it has now.",
    confirm: "Save",
    facts: [
      ["New job", JOB.trim()],
      ["Job now", "Write to alumni."],
    ],
  });
  expect(JSON.stringify(settingsCard(command, state))).not.toContain("alumni");
});

test("changed apps say what the bot gains, loses and has now", () => {
  const state = stateWith(bot("school", { apps: ["gmail/school", "github"] }));
  expect(
    words({ type: "bot.update", botId: "school", patch: { apps: ["gmail/school", "notion"] } }, state),
  ).toMatchObject({
    title: "Change what school can use?",
    facts: [
      ["Adds", "Notion"],
      ["Removes", "GitHub"],
      ["Can use now", "- Gmail · school\n- GitHub"],
    ],
  });
});

test("no settings change puts JSON, a command key or an id on the card", () => {
  const state = stateWith(bot("school", { name: "School", job: "Track classes." }));
  state.routines.r1 = {
    id: "r1",
    botId: "school",
    title: "Sweep",
    prompt: "Tidy notes",
    schedule: { kind: "weekly", time: "07:00", days: [1] },
    enabled: true,
    createdAt: 1,
    lastRunAt: null,
  };
  const botId = "school";
  const commands: Command[] = [
    { type: "account.name", app: "gmail", account: "school", label: "Campus mail" },
    { type: "plugin.set", plugin: "health", on: true },
    { type: "bot.create", id: "travel", job: "Watch flights.", apps: ["gmail/school"] },
    { type: "bot.delete", botId },
    { type: "bot.update", botId, patch: { paused: true } },
    { type: "bot.update", botId, patch: { tellsWhenDone: true } },
    { type: "bot.update", botId, patch: { color: "teal", blob: 1, accessory: null } },
    { type: "bot.update", botId, patch: { coding: { projects: ["chitti"], mode: "auto", unasked: false } } },
    { type: "bot.update", botId, patch: { voiceSettings: { voice: "auto", speed: "normal", language: "auto" } } },
    { type: "bot.update", botId, patch: { defaultAccounts: { gmail: "school" }, skills: ["cards"], name: "Uni" } },
    { type: "chat.send", botId, text: "Start on the essay" },
    { type: "chat.react", botId, itemId: "m1", emoji: "👍" },
    { type: "turn.stop", botId },
    { type: "call.end", botId, callId: "c1" },
    {
      type: "routine.add",
      botId,
      title: "Mail",
      prompt: "Read mail",
      schedule: { kind: "monthly", time: "08:00", day: 1 },
    },
    { type: "routine.update", routineId: "r1", patch: { prompt: "Tidy all notes", enabled: false } },
    { type: "routine.remove", routineId: "r1" },
    { type: "routine.run", routineId: "r1" },
    { type: "login.access", botId, login: "7f9c2ba4e88f827d616045507605853e", access: "never" },
    { type: "site.signIn", site: "moodle.example.edu", on: false },
  ];
  for (const command of commands) {
    const text = JSON.stringify(words(command, state));
    expect(text).not.toMatch(
      /\{\\"|botId|routineId|itemId|callId|tellsWhenDone|defaultAccounts|voiceSettings|\br1\b|7f9c2b|undefined|null/,
    );
  }
  expect(words({ type: "routine.update", routineId: "r1", patch: { prompt: "Tidy all notes" } }, state)).toMatchObject({
    title: "Change School’s routine “Sweep”?",
    facts: [
      ["What it does", "Tidy all notes"],
      ["What it does now", "Tidy notes"],
    ],
  });
});
