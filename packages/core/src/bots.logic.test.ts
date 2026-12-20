import { expect, test } from "bun:test";
import { orderBots, previewLine, roster } from "./bots.logic.ts";

test("bots needing you come first, then working, then done, newest first within each", () => {
  const bots = [
    { id: "errands", status: "done" as const, statusAt: 500 },
    { id: "research", status: "work" as const, statusAt: 100 },
    { id: "inbox", status: "need" as const, statusAt: 200 },
    { id: "school", status: "need" as const, statusAt: 300 },
    { id: "infra", status: "done" as const, statusAt: 900 },
  ];
  expect(orderBots(bots).map((b) => b.id)).toEqual(["school", "inbox", "research", "infra", "errands"]);
});

const rosterBot = (id: string, createdAt: number, primary = false) => ({ id, state: { bot: { createdAt, primary } } });

test("the roster pins the primary bot, then pinned bots, then the oldest, and lists the rest in their order", () => {
  const ordered = [
    rosterBot("cto", 5),
    rosterBot("school", 2),
    rosterBot("jobs", 3),
    rosterBot("jarvis", 6, true),
    rosterBot("dave", 1),
    rosterBot("career-ops", 4),
  ];
  const { pins, rest } = roster(ordered, (b) => b.id === "jobs");
  expect(pins.map((b) => b.id)).toEqual(["jarvis", "jobs", "dave"]);
  expect(rest.map((b) => b.id)).toEqual(["cto", "school", "career-ops"]);
});

test("three bots or fewer show as a plain list with no pinned row", () => {
  const ordered = [rosterBot("cto", 3), rosterBot("school", 1, true), rosterBot("jobs", 2)];
  expect(roster(ordered)).toEqual({ pins: [], rest: ordered });
});

test("a bot that needs you leads its preview with Needs you", () => {
  expect(previewLine("need", "Merge PR #42 into main?")).toEqual({
    lead: "Needs you",
    text: "Merge PR #42 into main?",
  });
  expect(previewLine("done", "Booked Tue at 4:30.")).toEqual({ lead: null, text: "Booked Tue at 4:30." });
});
