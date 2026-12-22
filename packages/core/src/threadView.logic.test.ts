import { expect, test } from "bun:test";
import type { ThreadQuestion } from "./protocol.ts";
import {
  answersAtOnce,
  askAnswers,
  durationLabel,
  NO_ANSWERS,
  pickOption,
  stepsLine,
  typeAnswer,
} from "./threadView.logic.ts";

const place: ThreadQuestion = { id: "place", question: "Where?", options: [], many: false };
const files: ThreadQuestion = { id: "files", question: "Which?", options: [], many: true };

test("a question is answered by one option or his own words, whichever came last", () => {
  const picked = pickOption(NO_ANSWERS, place, "Toolbar");
  expect(askAnswers([place], picked)).toEqual({ place: "Toolbar" });
  const typed = typeAnswer(picked, place, " In the menu ");
  expect(askAnswers([place], typed)).toEqual({ place: "In the menu" });
  expect(askAnswers([place], pickOption(typed, place, "Settings"))).toEqual({ place: "Settings" });
});

test("a question with many answers keeps every pick and his own words", () => {
  const both = pickOption(pickOption(NO_ANSWERS, files, "a.ts"), files, "b.ts");
  expect(askAnswers([files], typeAnswer(both, files, "c.ts"))).toEqual({ files: ["a.ts", "b.ts", "c.ts"] });
  expect(askAnswers([files], pickOption(both, files, "a.ts"))).toEqual({ files: ["b.ts"] });
});

test("nothing is sent until every question has an answer", () => {
  expect(askAnswers([place, files], pickOption(NO_ANSWERS, place, "Toolbar"))).toBeNull();
  expect(askAnswers([place], typeAnswer(NO_ANSWERS, place, "   "))).toBeNull();
  expect([answersAtOnce([place]), answersAtOnce([files]), answersAtOnce([place, files])]).toEqual([true, false, false]);
});

test("a group of steps reads as one line", () => {
  const steps = { kind: "steps" as const, id: "s", at: 0, endedAt: 125_000 };
  const read = { kind: "tool" as const, title: "Read a.ts" };
  const run = { kind: "command" as const, title: "Run the tests", failed: true as const };
  expect(stepsLine({ ...steps, steps: [read, run] }, false)).toBe("2 steps in 2m 5s · 1 failed");
  expect(stepsLine({ ...steps, steps: [read, run] }, true)).toBe("Run the tests");
  expect([durationLabel(200), durationLabel(3_600_000), durationLabel(5_400_000)]).toEqual(["1s", "1h", "1h 30m"]);
});
