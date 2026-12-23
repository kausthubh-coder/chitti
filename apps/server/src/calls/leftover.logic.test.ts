import { expect, test } from "bun:test";
import { saidToBot } from "./leftover.logic.ts";

const facts = { answersQuestion: false, saidTo: "assistant", kind: "work", done: false };

test.each([
  ["a request nobody dealt with", {}, "yes"],
  [
    "an answer to the open question, also after the voice's okay",
    { answersQuestion: true, kind: "talk", done: true },
    "yes",
  ],
  ["a request a later line dealt with", { done: true }, "no"],
  ["small talk", { kind: "talk" }, "no"],
  ["an order to someone near him", { saidTo: "other" }, "no"],
  ["an answer without the facts", { kind: undefined }, "unsure"],
])("%s", (_, change, verdict) => {
  expect(saidToBot({ ...facts, ...change })).toBe(verdict as "yes" | "no" | "unsure");
});
