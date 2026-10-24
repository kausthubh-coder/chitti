import { expect, test } from "bun:test";
import { shouldRotate } from "./session.logic.ts";

const session = { session: "s", startedAt: 0, lastTurnAt: 1_000_000, usedTokens: 50_000, windowTokens: 200_000 };

test("a session rotates after a long pause or when its context is 85% full", () => {
  expect(shouldRotate(session, 1_000_000 + 60_000)).toBe(false);
  expect(shouldRotate(session, 1_000_000 + 8 * 3_600_000)).toBe(true);
  expect(shouldRotate({ ...session, usedTokens: 170_000 }, 1_000_000 + 60_000)).toBe(true);
  expect(shouldRotate({ ...session, usedTokens: 170_000, windowTokens: null }, 1_000_000 + 60_000)).toBe(false);
  expect(shouldRotate(undefined, 0)).toBe(false);
});
