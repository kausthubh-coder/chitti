import { expect, test } from "bun:test";
import { chatList, chatSignal, orderBots } from "./bots.logic.ts";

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

const row = (id: string, pinnedAt?: number | null, statusAt = 0) => ({ id, statusAt, state: { bot: { pinnedAt } } });

test("nothing is pinned by default, and the list is every chat with the newest first", () => {
  const { pins, rest } = chatList([row("cto", undefined, 10), row("school", null, 30), row("jobs", undefined, 20)]);
  expect(pins).toEqual([]);
  expect(rest.map((b) => b.id)).toEqual(["school", "jobs", "cto"]);
});

test("a pinned chat sits in the pinned row, first pinned first, and never again in the list", () => {
  const { pins, rest } = chatList([row("cto", 30), row("school"), row("jobs", 10), row("dave", 20)]);
  expect(pins.map((b) => b.id)).toEqual(["jobs", "dave", "cto"]);
  expect(rest.map((b) => b.id)).toEqual(["school"]);
});

test("a chat's dot says it needs you first, then that it failed, then that it's unread", () => {
  const failed = { items: [{ kind: "user" }, { kind: "error" }, { kind: "note" }] };
  const quiet = { items: [{ kind: "error" }, { kind: "bot" }] };
  expect(chatSignal({ status: "need", state: failed }, true)).toBe("unread");
  expect(chatSignal({ status: "need", state: quiet }, false)).toBeNull();
  expect(chatSignal({ status: "done", state: failed }, true)).toBe("error");
  expect(chatSignal({ status: "work", state: failed }, false)).toBeNull();
  expect(chatSignal({ status: "done", state: quiet }, true)).toBe("unread");
  expect(chatSignal({ status: "done", state: quiet }, false)).toBeNull();
});
