import { expect, test } from "bun:test";
import { emptyState } from "@chitti/core/state.logic";
import { factsFor, isDuplicate, parseTidy, recall } from "./memory.logic.ts";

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

test("tidy proposals that touch unknown facts or mix scopes are dropped", () => {
  let n = 0;
  const answer = `Sure: {"proposals":[
    {"kind":"merge","factIds":["a","b"],"text":"Eastern time; Visa 4242, ask first.","reason":"related"},
    {"kind":"merge","factIds":["c","d"],"text":"x","reason":"mixes scopes"},
    {"kind":"forget","factIds":["zzz"],"text":null,"reason":"unknown"},
    {"kind":"rewrite","factIds":["d"],"text":"Keep Lenny's Newsletter, always.","reason":"clearer"}]}`;
  expect(parseTidy(answer, state, () => `p${++n}`, 9)).toEqual([
    {
      id: "p1",
      kind: "merge",
      factIds: ["a", "b"],
      text: "Eastern time; Visa 4242, ask first.",
      reason: "related",
      at: 9,
    },
    { id: "p2", kind: "rewrite", factIds: ["d"], text: "Keep Lenny's Newsletter, always.", reason: "clearer", at: 9 },
  ]);
  expect(parseTidy("no json here", state, () => "x", 9)).toEqual([]);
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
      prefers: null,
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
