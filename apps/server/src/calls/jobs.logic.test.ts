import { expect, test } from "bun:test";
import { saysStop } from "./jobs.logic.ts";

test("his own words must call a job off before anything is stopped", () => {
  const stops = [
    "Stop the taxi.",
    "Never mind the desks.",
    "Actually don't send that email.",
    "Forget about the poem.",
    "Call it off.",
    "I don’t need the desks.",
  ];
  const goesOn = ["Don't forget the taxi.", "Don't stop the desk search.", "How's the taxi going?", "Make it six."];
  expect(stops.filter((words) => !saysStop(words))).toEqual([]);
  expect(goesOn.filter(saysStop)).toEqual([]);
});
