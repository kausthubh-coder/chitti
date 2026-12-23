import { expect, test } from "bun:test";
import { type Helper, helperOf, NO_WORK, newJob, saysStop } from "./jobs.logic.ts";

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

const helper = (title: string, brief: string, startedAt = 2): Helper => ({
  workId: title,
  revision: 0,
  title,
  brief,
  startedAt,
});
const onIt = (names: string[], helpers: Helper[]) => {
  const jobs = names.map((name) => newJob(name, name, 1));
  return jobs.map((job) => helperOf(job, jobs, { ...NO_WORK, helpers })?.title ?? null);
};

test("a job is tied to a helper only when no other reading is possible", () => {
  const taxi = helper("Taxi ride", "Book a taxi to the airport for 9, after his lab ends.");
  const report = helper("Report date", "Check the date of the lab report.");
  expect(onIt(["lab report", "airport taxi"], [taxi, report])).toEqual(["Report date", "Taxi ride"]);

  const cab = helper("Cab booking", "Book a cab for 9, once the lab report is handed in.");
  expect(onIt(["lab report", "ride home"], [cab])).toEqual([null, null]);

  const labs = helper("Lab booking", "Book the lab for Friday, before the lab report is due.");
  expect(onIt(["lab report", "Friday slot"], [labs])).toEqual([null, null]);

  const first = helper("Lab report", "Check the lab report for biology.");
  const second = helper("Physics report", "Check the lab report for physics.");
  expect(onIt(["lab report"], [first, second])).toEqual([null]);
  expect(onIt(["lab report"], [helper("Lab report", "Send the lab report.", 0)])).toEqual([null]);
  expect(onIt(["it"], [report])).toEqual([null]);
});
