import { expect, test } from "bun:test";
import { historyEntries, toolTitle } from "./history.logic.ts";
import type { ApprovalRecord, ToolUse } from "./protocol.ts";

const use = (id: string, at: number, outcome: ToolUse["outcome"]): ToolUse => ({
  id,
  at,
  outcome,
  botId: "inbox",
  app: "gmail",
  tool: "GMAIL_FETCH_EMAILS",
});
const answer = (seq: number, decidedAt: number, more: Partial<ApprovalRecord> = {}): ApprovalRecord => ({
  seq,
  itemId: `i${seq}`,
  botId: "infra",
  card: { type: "approval", action: "pay", title: "Renew kausthubh.dev", rows: [], confirm: "Pay", decline: "Don't" },
  askedAt: 0,
  decidedAt,
  result: "approved",
  via: "web",
  ...more,
});

test("answers and tools are one list, newest first, and an answered tool shows once", () => {
  const list = historyEntries(
    [answer(1, 20)],
    [use("a", 10, "allowed"), use("b", 21, "approved"), use("c", 30, "failed")],
  );
  expect(list.map(({ title, result, bad }) => [title, result, bad])).toEqual([
    ["Read emails", "Gmail · It didn't work", true],
    ["Renew kausthubh.dev", "You said yes", false],
    ["Read emails", "Gmail · Without asking", false],
  ]);
});

test("an answer says where it was given, and a saved approval says so", () => {
  const results = historyEntries(
    [
      answer(3, 3, { via: "chitti" }),
      answer(2, 2, { via: "call", result: "denied" }),
      answer(1, 1, { via: "notification" }),
    ],
    [],
  ).map(({ result }) => result);
  expect(results).toEqual([
    "You said yes to this for good",
    "You said no on a call",
    "You said yes from a notification",
  ]);
});

test("a page a bot read shows its address", () => {
  const read = (address?: string) =>
    historyEntries([], [{ ...use("a", 1, "allowed"), app: "web", tool: "read_page", address }])[0];
  expect(read("https://www.tides.test/today?day=1")).toMatchObject({
    title: "Read page",
    result: "tides.test/today?day=1 · Without asking",
  });
  expect(read(`https://tides.test/${"a".repeat(500)}`)?.result).toBe(`tides.test/${"a".repeat(108)}… · Without asking`);
  expect(read()?.result).toBe("Web · Without asking");
});

test("tool names read as words", () => {
  expect(toolTitle({ app: "phone.alarms", tool: "alarms.set" })).toBe("Set");
  expect(toolTitle({ app: "gmail", tool: "GMAIL_CREATE_EMAIL_DRAFT" })).toBe("Create email draft");
  expect(toolTitle({ app: "drive", tool: "files.get" })).toBe("Read files");
  expect(toolTitle({ app: "gmail", tool: "users.messages.modify" })).toBe("Change messages");
  expect(toolTitle({ app: "card", tool: "fill_card shop.com" })).toBe("Fill card shop com");
});
