import { expect, test } from "bun:test";
import { proposalButtons, proposalTitle, untilLabel } from "./memory.logic.ts";

const fact = (until?: number | null) => ({
  id: "a",
  scope: "school",
  text: "HW17 due",
  source: "Moodle",
  at: 0,
  pinned: false,
  until,
});

test("a fact's end date reads as until before it passes and ended after", () => {
  const due = new Date(2026, 9, 26, 23, 59).getTime();
  expect(untilLabel(fact(due), new Date(2026, 9, 25).getTime())).toBe(" · until Oct 26");
  expect(untilLabel(fact(due), new Date(2026, 9, 28).getTime())).toBe(" · ended Oct 26");
  expect(untilLabel(fact(), 0)).toBe("");
  expect(untilLabel(fact(null), 0)).toBe("");
});

test("review cards say where a suggestion came from and what each button does", () => {
  const base = { id: "p", factIds: [], text: "x", at: 0 };
  const add = { ...base, kind: "add" as const, reason: "From school's chat", scope: "school" };
  const merge = { ...base, kind: "merge" as const, factIds: ["a", "b"], reason: "same" };
  const noteRewrite = { ...base, kind: "rewrite" as const, factIds: ["a"], reason: "From school's chat" };
  expect(proposalTitle(add, 0)).toBe("From school's chat: remember this?");
  expect(proposalButtons(add)).toEqual({ accept: "Remember", reject: "Skip" });
  expect(proposalTitle(merge, 2)).toBe("Last night's tidy wants to merge 2 facts");
  expect(proposalTitle(noteRewrite, 1)).toBe("From school's chat: reword this?");
  expect(proposalTitle({ ...noteRewrite, reason: "clearer" }, 1)).toBe("Last night's tidy wants to reword this");
});
