import { expect, test } from "bun:test";
import { Command, JOB_MAX } from "./protocol.ts";
import {
  nameProblem,
  needsLine,
  newBotCommand,
  newBotId,
  READY_GROUPS,
  readyBots,
  searchReadyBots,
  swipedBots,
} from "./readyBots.logic.ts";
import { applyEvent, emptyState } from "./state.logic.ts";

const withBot = (id: string, name?: string) =>
  applyEvent(emptyState(), {
    type: "bot.created",
    seq: 1,
    at: 1,
    bot: { id, name, color: "blue", blob: 0, job: "", task: "", apps: [], skills: [], createdAt: 1 },
  });

test("a ready-made bot he already has, by id or by name, isn't offered again", () => {
  const ids = (state = emptyState()) => readyBots(state).map(({ id }) => id);
  expect(ids()).toContain("money");
  expect(ids(withBot("money"))).not.toContain("money");
  expect(ids(withBot("bills", "Money"))).not.toContain("money");
});

test("the phone swipes through seven, and the next one fills in for a bot he already has", () => {
  const ids = (state = emptyState()) => swipedBots(state).map(({ id }) => id);
  expect(ids()).toEqual(["school", "inbox", "errands", "research", "code", "money", "career"]);
  expect(ids(withBot("money"))).toEqual(["school", "inbox", "errands", "research", "code", "career", "briefing"]);
});

test("each ready-made bot has its own name and look, a group and the accounts it needs", () => {
  const all = readyBots(emptyState());
  expect(new Set(all.map(({ id }) => id)).size).toBe(all.length);
  expect(new Set(all.map(({ look }) => JSON.stringify(look))).size).toBe(all.length);
  for (const { value } of READY_GROUPS) expect(all.filter(({ group }) => group === value).length).toBeGreaterThan(2);
  const needs = (id: string) => needsLine(all.find((bot) => bot.id === id)!);
  expect(needs("briefing")).toBe("Needs Gmail and Calendar");
  expect(needs("inbox")).toBe("Needs Gmail");
  expect(needs("travel")).toBe("No account needed");
});

test("search finds a ready-made bot by its name, its job or the account it needs", () => {
  const all = readyBots(emptyState());
  const found = (query: string) => searchReadyBots(all, query).map(({ id }) => id);
  expect(found("travel")).toEqual(["travel"]);
  expect(found("my birthdays")).toEqual(["people"]);
  expect(found("github")).toEqual(["reviews"]);
  expect(found("water my plants")).toEqual([]);
  expect(found("  ")).toEqual(all.map(({ id }) => id));
});

test("his own bot keeps the job he wrote, and an empty one stays empty", () => {
  const own = (job: string) =>
    newBotCommand(emptyState(), { name: "Trip", job, look: { color: "blue", blob: 0, accessory: null } }).job;
  expect(own("  Find cheap flights home.\n")).toBe("Find cheap flights home.");
  expect(own(" \n ")).toBe("");
});

test("every ready-made bot starts on Ask with only its own job, and greets him", () => {
  for (const { id, job, look } of readyBots(emptyState())) {
    const command = newBotCommand(emptyState(), { name: id, job, look });
    expect(Command.parse(command)).toEqual(command);
    expect(command).toMatchObject({
      id,
      job,
      apps: [],
      screenAccess: { browser: true, mac: true, downloads: "ask" },
      greet: true,
    });
    expect(job.length).toBeLessThan(JOB_MAX);
  }
});

test("his own bot gets an id from its name, in any script, and never one that is taken", () => {
  expect(newBotId(emptyState(), "Garden")).toBe("garden");
  expect(newBotId(emptyState(), "2nd Café & Tea!")).toBe("nd-cafe-tea");
  expect(newBotId(emptyState(), "दोस्त")).toBe("bot");
  expect(newBotId(emptyState(), "Team")).toBe("team-2");
  expect(newBotId(withBot("garden"), "Garden!")).toBe("garden-2");
  const long = newBotId(emptyState(), "a very long name for one little bot");
  expect(Command.safeParse({ type: "bot.create", id: long, job: "" }).success).toBe(true);
  expect(nameProblem(withBot("x", "Garden"), " garden ")).toBe("That name is taken. Try another.");
  expect(nameProblem(emptyState(), "garden")).toBeNull();
});
