import { expect, test } from "bun:test";
import type { ApprovalCard } from "@chitti/core/protocol";
import { sameTarget, targetOf } from "./sameTarget.logic.ts";

const card = (action: ApprovalCard["action"], to: string | null, site?: string) =>
  targetOf({
    type: "approval",
    action,
    title: "",
    rows: to ? [["To", to]] : [],
    ...(site ? { site } : {}),
    confirm: "Send",
    decline: "Don't",
  });

test.each([
  ["the same address written differently", card("send", "Mom <mom@a.edu>"), card("send", "MOM@a.edu"), true],
  ["a name and a number that may be one person", card("send", "Mom"), card("send", "+17045550100"), true],
  ["a send that doesn't say who gets it", card("send", null, "https://a.com"), card("send", "mom@a.edu"), true],
  ["the same site twice", card("post", null, "https://www.x.com"), card("post", null, "https://x.com"), true],
  ["two people", card("send", "mom@a.edu"), card("send", "dad@a.edu"), false],
  ["two names", card("send", "Mom"), card("send", "Dad"), false],
  ["two sites", card("post", null, "https://x.com"), card("post", null, "https://linkedin.com"), false],
])("%s", (_, one, other, same) => {
  expect(sameTarget(one, other)).toBe(same);
  expect(sameTarget(other, one)).toBe(same);
});
