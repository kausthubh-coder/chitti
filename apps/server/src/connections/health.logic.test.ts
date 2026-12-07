import { expect, test } from "bun:test";
import type { AccountHealthRecord } from "@chitti/core/protocol";
import { mergeHealth } from "./health.logic.ts";

const dec6 = Date.parse("2026-12-06T17:00:00Z");
const dec7 = Date.parse("2026-12-07T17:00:00Z");
const local: AccountHealthRecord = {
  health: "signin",
  problem: "Cloudflare stopped accepting the sign-in on Dec 6",
  at: dec6,
};

test.each([
  ["healthy", { health: "working", problem: null, checkedAt: dec7 }],
  ["expired", { health: "signin", problem: "Cloudflare stopped accepting the sign-in on Dec 7", checkedAt: dec7 }],
  ["misconfigured", { health: "failing", problem: "Cloudflare answered with an error on Dec 7", checkedAt: dec7 }],
  ["degraded", { health: "failing", problem: "Cloudflare answered with an error on Dec 7", checkedAt: dec7 }],
] as const)("the newer %s Executor verdict wins and hides provider diagnostics", (status, expected) => {
  const verdict = { status, checkedAt: dec7, reason: "provider has sensitive data", detail: "private response body" };
  expect(mergeHealth("Cloudflare", verdict, local)).toEqual(expected);
});

test("a more recent Chitti result wins over an Executor verdict", () => {
  expect(mergeHealth("Cloudflare", { status: "healthy", checkedAt: dec6 - 1 }, local)).toEqual({
    health: "signin",
    problem: "Cloudflare stopped accepting the sign-in on Dec 6",
    checkedAt: dec6,
  });
});

test.each([null, { status: "unknown", checkedAt: dec7 }])("an unavailable verdict falls back to Chitti", (verdict) => {
  expect(mergeHealth("Cloudflare", verdict, local)).toEqual({
    health: "signin",
    problem: "Cloudflare stopped accepting the sign-in on Dec 6",
    checkedAt: dec6,
  });
  expect(mergeHealth("Cloudflare", verdict)).toEqual({ health: "working", problem: null, checkedAt: null });
});
