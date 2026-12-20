import { expect, test } from "bun:test";
import { emptyState } from "@chitti/core/state.logic";
import { factsFor, isDuplicate, parseTidy, recall, taskMemory, tidyEvents } from "./memory.logic.ts";

const fact = (id: string, scope: string, text: string, at = 1, pinned = false) => ({
  id,
  scope,
  text,
  source: "you said it",
  at,
  pinned,
});
const state = {
  ...emptyState(),
  facts: {
    a: fact("a", "team", "Goes by Kausthubh; Eastern time.", 1),
    b: fact("b", "team", "Purchases use the Visa ending 4242, and always ask first.", 2, true),
    c: fact("c", "school", "Courses: Econ 201, CS 220, Writing 150.", 3),
    d: fact("d", "inbox", "Keep Lenny's Newsletter.", 4),
  },
};

test("a bot sees shared facts and its own, pinned first, never another bot's", () => {
  expect(factsFor(state, "school").map((f) => f.id)).toEqual(["b", "c", "a"]);
  expect(recall(state, "school", "which courses?").map((f) => f.id)).toEqual(["c"]);
  expect(recall(state, "school", "newsletter")).toEqual([]);
});

test("the same fact in other words isn't saved twice", () => {
  expect(isDuplicate(state, "school", "goes by kausthubh, eastern time")).toBe(true);
  expect(isDuplicate(state, "school", "Goes by K.")).toBe(false);
});

test("tidy changes that touch unknown facts or mix scopes are dropped", () => {
  const answer = `Sure: {"changes":[
    {"kind":"merge","factIds":["a","b"],"text":"Eastern time; Visa 4242, ask first."},
    {"kind":"merge","factIds":["c","d"],"text":"x"},
    {"kind":"forget","factIds":["zzz"],"text":null},
    {"kind":"rewrite","factIds":["d"],"text":"Keep Lenny's Newsletter, always."}]}`;
  expect(parseTidy(answer, state)).toEqual([
    { kind: "merge", factIds: ["a", "b"], text: "Eastern time; Visa 4242, ask first." },
    { kind: "rewrite", factIds: ["d"], text: "Keep Lenny's Newsletter, always." },
  ]);
  expect(parseTidy("no json here", state)).toEqual([]);
});

test("a merge keeps the first fact with the merged text and forgets the rest; pinned facts are never touched", () => {
  const merging = {
    ...state,
    facts: {
      ...state.facts,
      e: fact("e", "school", "Prefers brief answers."),
      f: fact("f", "school", "Likes short replies; reads on his phone between classes."),
    },
  };
  const text = "Likes short replies; reads on his phone between classes.";
  expect(tidyEvents(merging, { kind: "merge", factIds: ["f", "e"], text }, 9, () => "x")).toEqual([
    { type: "fact.removed", factId: "e" },
    { type: "fact.updated", factId: "f", patch: { text } },
  ]);
  expect(tidyEvents(merging, { kind: "forget", factIds: ["b"], text: null }, 9, () => "x")).toEqual([]);
  expect(tidyEvents(merging, { kind: "merge", factIds: ["a", "b"], text: "Eastern" }, 9, () => "x")).toEqual([]);
});

test("a bot that reads another bot's memory sees those facts too, and other bots still don't", () => {
  const bot = (id: string, memoryFrom?: string[]) => ({
    bot: {
      id,
      color: "blue" as const,
      blob: 0,
      about: "",
      task: "",
      apps: [],
      skills: [],
      createdAt: 0,
      ...(memoryFrom ? { memoryFrom } : {}),
    },
    items: [],
    turn: null,
    harness: null,
    sessions: {},
  });
  const withStudy = { ...state, bots: { study: bot("study", ["school"]), inbox: bot("inbox") } };
  expect(factsFor(withStudy, "study").map((f) => f.id)).toEqual(["b", "c", "a"]);
  expect(recall(withStudy, "study", "courses").map((f) => f.id)).toEqual(["c"]);
  expect(factsFor(withStudy, "inbox").map((f) => f.id)).toEqual(["b", "d", "a"]);
});

test("the nightly tidy never adds or rewrites a rule about using AI", () => {
  const add = {
    kind: "add" as const,
    factIds: [],
    scope: "team",
    text: "Using Copilot on CSC 217 labs is misconduct.",
  };
  expect(tidyEvents(state, add, 9, () => "x")).toEqual([]);
  expect(
    tidyEvents(
      state,
      { kind: "rewrite", factIds: ["c"], text: "Courses: Econ 201, CS 220; AI is banned in all." },
      9,
      () => "x",
    ),
  ).toEqual([]);
  expect(tidyEvents(state, { ...add, text: "CSC 217 labs are done in teams of 2-3." }, 9, () => "x")).toEqual([
    {
      type: "fact.added",
      fact: {
        id: "x",
        scope: "team",
        text: "CSC 217 labs are done in teams of 2-3.",
        source: "learned from chat",
        at: 9,
        pinned: false,
      },
    },
  ]);
});

test("recall understands CV, résumé and common names for job applications without crossing scopes", () => {
  const jobs = {
    ...state,
    facts: {
      cv: fact("cv", "jobs", "Use my systems CV for internships."),
      resume: fact("resume", "team", "Keep the résumé to one page."),
      private: fact("private", "school", "My CV for research."),
      typo: fact("typo", "jobs", "Leave GPA off LinkedIn."),
    },
  };
  expect(recall(jobs, "jobs", "resume").map((f) => f.id)).toEqual(["resume", "cv"]);
  expect(recall(jobs, "jobs", "CV").map((f) => f.id)).toEqual(["cv", "resume"]);
  expect(recall(jobs, "jobs", "linkdin").map((f) => f.id)).toEqual(["typo"]);
});

test("standing choices survive a run of newer deadlines on the same topic", () => {
  const facts = {
    pref: fact("pref", "jobs", "Use the short résumé for internship applications."),
    ...Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [
        i,
        {
          ...fact(String(i), "jobs", `Internship applications close at company ${i} tomorrow.`, i + 2),
          until: 999,
          source: "job board",
        },
      ]),
    ),
  };
  const note = taskMemory({ ...emptyState(), facts }, "jobs", "Check internship applications", 100);
  expect(note).toContain("Use the short résumé");
  expect(note).toContain("company 9");
  expect(note).not.toContain("company 0");
  expect(taskMemory({ ...emptyState(), facts }, "jobs", "Can you help me with this?", 100)).toBe("");
});

test("task context keeps the pinned rule and the standing choice beside recent exact matches", () => {
  const facts = {
    rule: fact("rule", "team", "Ask before paying for a flight.", 1, true),
    preference: fact("preference", "travel", "He prefers aisle seats on flights.", 2),
    ...Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [
        i,
        fact(String(i), "travel", `Flight reservations for trip ${i}.`, 10 + i),
      ]),
    ),
  };
  const note = taskMemory({ ...emptyState(), facts }, "travel", "Check flight reservations");
  expect(note).toContain("Ask before paying");
  expect(note).toContain("prefers aisle seats");
  expect(note).toContain("trip 9");
  expect(note.split("\n- ")).toHaveLength(6);
});

test("recall matches common phrases and equivalent terms without ranking them above exact wording", () => {
  const facts = {
    tz: fact("tz", "team", "His timezone is Eastern."),
    due: fact("due", "school", "Project due date is Friday."),
    deadline: fact("deadline", "school", "Thesis deadline is Monday."),
    private: fact("private", "inbox", "Flight booking deadline."),
  };
  const state = { ...emptyState(), facts };
  expect(recall(state, "school", "What is my time zone?").map((f) => f.id)).toEqual(["tz"]);
  expect(recall(state, "school", "deadline").map((f) => f.id)).toEqual(["deadline", "due"]);
  expect(taskMemory(state, "school", "Check the deadline")).toContain("Project due date");
  expect(taskMemory(state, "school", "Check the deadline")).not.toContain("Flight booking");
});
