import { expect, test } from "bun:test";
import { parseSkillInvocation } from "./skillInvocation.logic.ts";

test.each([
  ["/poteto-mode fix the login bug", { command: "/poteto-mode", name: "poteto-mode" }],
  ["$poteto-mode\nfix the login bug", { command: "$poteto-mode", name: "poteto-mode" }],
  ["/notes_v2", { command: "/notes_v2", name: "notes_v2" }],
  ["/meeting.notes summarize this", { command: "/meeting.notes", name: "meeting.notes" }],
  ["/", null],
  ["$", null],
  ["please /poteto-mode run", null],
  [" /poteto-mode run", null],
  ["/poteto-mode, please", null],
  ["/poteto-mode/SKILL.md", null],
  ["/../../secrets", null],
  ["//poteto-mode", null],
] as const)("parses a leading skill command in %j", (text, expected) => {
  expect(parseSkillInvocation(text)).toEqual(expected);
});
