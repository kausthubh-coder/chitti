import { expect, test } from "bun:test";
import { canHold, pausedByTakeOver } from "./leases.logic.ts";

test("native apps are one bot at a time, and nobody but him while he has the Mac", () => {
  const busy = { apps: { holder: "infra", since: 0, epoch: 3 } };
  expect(canHold(busy, "apps", "infra")).toEqual({ ok: true, epoch: 3 });
  expect(canHold(busy, "apps", "school")).toEqual({ ok: false, heldBy: "infra" });
  expect(canHold({}, "apps", "school")).toEqual({ ok: true, epoch: 1 });
  const taken = { desktop: { holder: "you", since: 0, epoch: 1 } };
  expect(canHold(taken, "apps", "school")).toEqual({ ok: false, heldBy: "you" });
  expect(canHold(taken, "browser:research", "you")).toEqual({ ok: true, epoch: 1 });
});

test("taking over the Mac pauses the bot using apps; a bot whose browser he holds is not the apps holder", () => {
  expect(
    pausedByTakeOver({
      apps: { holder: "infra", since: 0, epoch: 1 },
      "browser:research": { holder: "you", since: 0, epoch: 1 },
    }),
  ).toEqual(["infra"]);
  expect(pausedByTakeOver({})).toEqual([]);
});
