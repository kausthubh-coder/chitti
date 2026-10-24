import { expect, test } from "bun:test";
import { stepsLine } from "./chat.logic.ts";

test("one or two steps read as one sentence; more are counted", () => {
  expect(
    stepsLine([
      { kind: "search", title: "Searched Drive" },
      { kind: "tool", title: "Read PS4_final.pdf" },
    ]),
  ).toBe("Searched Drive, read PS4_final.pdf");
  expect(
    stepsLine([
      { kind: "browse", title: "Opened Moodle" },
      { kind: "command", title: "Ran a script" },
      { kind: "tool", title: "Filled your school login" },
    ]),
  ).toBe("Opened Moodle, filled your school login and 1 more");
  expect(stepsLine([])).toBe("Working");
});
