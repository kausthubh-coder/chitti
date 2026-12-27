import { expect, test } from "bun:test";
import { historyEntries, startOf, titleOf, toolTitle } from "./history.logic.ts";
import type { ApprovalRecord, AppState, ToolUse } from "./protocol.ts";
import { emptyState } from "./state.logic.ts";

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

test("tool names read as words", () => {
  expect(toolTitle({ app: "phone.alarms", tool: "alarms.set" })).toBe("Set");
  expect(toolTitle({ app: "gmail", tool: "GMAIL_CREATE_EMAIL_DRAFT" })).toBe("Create email draft");
  expect(toolTitle({ app: "drive", tool: "files.get" })).toBe("Read files");
  expect(toolTitle({ app: "gmail", tool: "users.messages.modify" })).toBe("Change messages");
  expect(toolTitle({ app: "card", tool: "fill_card shop.com" })).toBe("Fill card shop com");
});

test("a tool of a Google app reads without the app's long name", () => {
  expect(toolTitle({ app: "drive", tool: "drive/school/GOOGLEDRIVE_FIND_FILE" })).toBe("Find file");
  expect(toolTitle({ app: "cal", tool: "cal/main/GOOGLECALENDAR_EVENTS_LIST" })).toBe("Look at events");
});

test("a row says what was touched or how many, and reads as before when that wasn't saved", () => {
  const title = (app: string, tool: string, subject?: string) => titleOf({ app, tool, subject });
  expect(title("gmail", "gmail/school/GMAIL_FETCH_EMAILS", "14 emails")).toBe("Read 14 emails");
  expect(title("gmail", "gmail/school/GMAIL_BATCH_MODIFY_MESSAGES", "1 email")).toBe("Change 1 email");
  expect(title("notion", "notion/main/NOTION_SEARCH_NOTION_PAGE", "3 pages")).toBe("Find 3 pages");
  expect(title("drive", "drive/school/GOOGLEDRIVE_GET_FILE_METADATA", "Lab 7 handout")).toBe(
    "Read file metadata: Lab 7 handout",
  );
  expect(title("github", "github/main/GITHUB_CREATE_AN_ISSUE", "chitti")).toBe("Create an issue: chitti");
  expect(title("phone.calendar", "calendar.events", "4 events")).toBe("Look at 4 events");
  expect(title("phone.alarms", "alarms.set", "1 timer")).toBe("Set 1 timer");
  expect(title("kriyan", "planner_sync", "12 items")).toBe("Sync 12 items");
  expect(title("kriyan", "planner_sync 12")).toBe("Planner sync 12");
  expect(title("gmail", "gmail/school/GMAIL_FETCH_EMAILS")).toBe("Read emails");
});

test("an opened row says what started it and where to go", () => {
  const routine: AppState["routines"][string] = {
    id: "r1",
    botId: "inbox",
    title: "Morning cleanup",
    prompt: "",
    schedule: { kind: "weekly", time: "07:00", days: [1] },
    enabled: true,
    createdAt: 0,
    lastRunAt: null,
  };
  const state = { ...emptyState(), routines: { r1: routine } };
  const start = (more: Partial<ToolUse>) => startOf({ ...use("a", 1, "allowed"), ...more }, state);
  expect(start({})).toBeNull();
  expect(start({ origin: { type: "chat" }, messageId: "m1" })).toEqual({
    text: "Started by you in the chat",
    routine: null,
    itemId: "m1",
  });
  expect(start({ origin: { type: "routine", routineId: "r1" } })).toEqual({
    text: "Started by routine Morning cleanup",
    routine: { id: "r1", botId: "inbox" },
  });
  expect(start({ origin: { type: "routine", routineId: "gone", title: "Old one" } })).toEqual({
    text: "Started by routine Old one",
    routine: null,
  });
  expect(start({ origin: { type: "signal", kind: "gmail", signalId: "s", routineId: "r1" } })).toEqual({
    text: "From an email",
    routine: { id: "r1", botId: "inbox" },
  });
  expect(start({ origin: { type: "card", cardId: "c1" } })).toEqual({
    text: "Follows your earlier answer",
    routine: null,
    itemId: "c1",
  });
});
