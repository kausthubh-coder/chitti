import { expect, test } from "bun:test";
import { canHold } from "./leases.logic.ts";

test("native apps are one bot at a time, and nobody but him while he has the Mac", () => {
  const busy = { apps: { holder: "infra", since: 0, epoch: 3 } };
  expect(canHold(busy, "apps", "infra")).toEqual({ ok: true, epoch: 3 });
  expect(canHold(busy, "apps", "school")).toEqual({ ok: false, heldBy: "infra", blocker: "apps" });
  expect(canHold({}, "apps", "school")).toEqual({ ok: true, epoch: 1 });
  const taken = { desktop: { holder: "you", since: 0, epoch: 1 } };
  expect(canHold(taken, "apps", "school")).toEqual({ ok: false, heldBy: "you", blocker: "desktop" });
  expect(canHold(taken, "browser:research", "you")).toEqual({ ok: true, epoch: 1 });
});
