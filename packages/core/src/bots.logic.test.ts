import { expect, test } from "bun:test";
import { orderBots } from "./bots.logic.ts";

test("bots needing you come first, then working, then done, newest first within each", () => {
  const bots = [
    { id: "errands", status: "done" as const, statusAt: 500 },
    { id: "research", status: "work" as const, statusAt: 100 },
    { id: "inbox", status: "need" as const, statusAt: 200 },
    { id: "school", status: "need" as const, statusAt: 300 },
    { id: "infra", status: "done" as const, statusAt: 900 },
  ];
  expect(orderBots(bots).map((b) => b.id)).toEqual(["school", "inbox", "research", "infra", "errands"]);
});
