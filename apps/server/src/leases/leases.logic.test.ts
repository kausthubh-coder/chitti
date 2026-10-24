import { expect, test } from "bun:test";
import { canHold, pausedByTakeOver, siteResource } from "./leases.logic.ts";

test("native apps are one bot at a time, and nobody but him while he has the Mac", () => {
  const busy = { apps: { holder: "infra", since: 0, epoch: 3 } };
  expect(canHold(busy, "apps", "infra")).toEqual({ ok: true, epoch: 3 });
  expect(canHold(busy, "apps", "school")).toEqual({ ok: false, heldBy: "infra" });
  expect(canHold({}, "apps", "school")).toEqual({ ok: true, epoch: 1 });
  const taken = { desktop: { holder: "you", since: 0, epoch: 1 } };
  expect(canHold(taken, "apps", "school")).toEqual({ ok: false, heldBy: "you" });
  expect(canHold(taken, "tab:research", "research")).toEqual({ ok: true, epoch: 1 });
});

test("taking over pauses the bot using apps; tab bots keep going", () => {
  expect(
    pausedByTakeOver({
      apps: { holder: "infra", since: 0, epoch: 1 },
      "tab:research": { holder: "research", since: 0, epoch: 1 },
    }),
  ).toEqual(["infra"]);
  expect(pausedByTakeOver({})).toEqual([]);
  expect(siteResource("www.Moodle.school.edu")).toBe("site:moodle.school.edu");
});
