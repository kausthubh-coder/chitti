import { expect, test } from "bun:test";
import { chatList, orderBots, rowWords } from "./bots.logic.ts";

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

const asks = (id: string, statusAt: number, pinnedAt?: number) => ({
  ...row(id, pinnedAt, statusAt),
  status: "need" as const,
  card: { id: `${id}-card` },
});
const quiet = (id: string, statusAt: number, pinnedAt?: number) => ({
  ...row(id, pinnedAt, statusAt),
  status: "done" as const,
  card: null,
});
const names = (rows: readonly { id: string }[]) => rows.map((b) => b.id);

test("the bot that has waited longest stands alone, the others wait in line, then pins, then the rest", () => {
  const list = chatList([
    quiet("travel", 90),
    asks("cto", 70),
    quiet("school", 10, 2),
    asks("infra", 50, 3),
    quiet("research", 20, 1),
    quiet("gym", 95),
  ]);
  expect(list.spot?.id).toBe("infra");
  expect(list.pins).toEqual([]);
  expect(names(list.rest)).toEqual(["cto", "research", "school", "gym", "travel"]);
});

test("a skipped bot gives up the spot but stays above the rest, and a new question brings it back", () => {
  const rows = [quiet("travel", 90), asks("infra", 50), asks("cto", 70)];
  const next = chatList(rows, { skipped: ["infra-card"] });
  expect(next.spot?.id).toBe("cto");
  expect(names(next.rest)).toEqual(["infra", "travel"]);
  const none = chatList([quiet("school", 5, 1), ...rows], { skipped: ["infra-card", "cto-card"] });
  expect(none.spot).toBeNull();
  expect(names(none.pins)).toEqual(["school"]);
  expect(names(none.rest)).toEqual(["infra", "cto", "travel"]);
  const again = chatList([{ ...asks("infra", 99), card: { id: "infra-new" } }], { skipped: ["infra-card"] });
  expect(again.spot?.id).toBe("infra");
});

test("the chat he has open, or a bot that is calling, never takes the spot", () => {
  const rows = [asks("infra", 50), asks("cto", 70), { ...asks("school", 10), card: null }];
  const list = chatList(rows, { open: "infra" });
  expect(list.spot?.id).toBe("cto");
  expect(names(list.rest)).toEqual(["school", "infra"]);
});

test("a screen reader hears what a face shows", () => {
  expect(rowWords({ status: "need" }, false, true, true)).toEqual(["Waiting for you", "Unread", "Pinned"]);
  expect(rowWords({ status: "work" }, true, false, false)).toEqual(["Working"]);
  expect(rowWords({ status: "done" }, true, false, false)).toEqual(["Something went wrong"]);
  expect(rowWords({ status: "done" }, false, false, false)).toEqual([]);
});
