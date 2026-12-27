import { expect, test } from "bun:test";
import { accountSubject } from "./subject.logic.ts";

const gmail = (method: string, args: Record<string, unknown>, result?: unknown) =>
  accountSubject({ app: "gmail", method }, args, result);

const PRIVATE = {
  query: "from:priya@example.test biopsy",
  recipient_email: "priya@example.test",
  subject: "Biopsy results",
  body: "They came back clear.",
  title: "Biopsy results",
  name: "Priya",
  message_id: "18c5f5d1a2b3c4d5",
};

test("reading mail keeps how many emails, never what they say or what was searched", () => {
  const messages = [
    { sender: "priya@example.test", subject: "Biopsy results", messageText: "They came back clear." },
    { sender: "no-reply@duo.example", subject: "Your code is 482913", messageText: "482913" },
  ];
  expect(gmail("GMAIL_FETCH_EMAILS", PRIVATE, { messages })).toBe("2 emails");
  expect(gmail("GMAIL_FETCH_EMAILS", PRIVATE)).toBeUndefined();
});

test.each([
  "GMAIL_SEND_EMAIL",
  "GMAIL_CREATE_EMAIL_DRAFT",
  "GMAIL_REPLY_TO_THREAD",
  "GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
  "GMAIL_SEARCH_PEOPLE",
  "GMAIL_SOMETHING_NEW",
])("%s keeps nothing", (method) => {
  expect(gmail(method, PRIVATE, { ...PRIVATE, messageText: "They came back clear." })).toBeUndefined();
});

test("changing mail counts the emails picked", () => {
  expect(gmail("GMAIL_BATCH_MODIFY_MESSAGES", { messageIds: ["a", "b", "c"] })).toBe("3 emails");
});

test("known files, events, pages and repos are named", () => {
  const named = (app: string, method: string, args: Record<string, unknown>, result?: unknown) =>
    accountSubject({ app, method }, args, result);
  expect(named("drive", "GOOGLEDRIVE_FIND_FILE", { q: "salary" }, { files: [{ name: "Salary" }] })).toBe("1 file");
  expect(named("drive", "GOOGLEDRIVE_GET_FILE_METADATA", { fileId: "x" }, { name: "Lab 7 handout" })).toBe(
    "Lab 7 handout",
  );
  expect(named("drive", "GOOGLEDRIVE_CREATE_FILE_FROM_TEXT", { file_name: "Notes", text_content: "Dear diary" })).toBe(
    "Notes",
  );
  expect(
    named("cal", "GOOGLECALENDAR_CREATE_EVENT", {
      summary: "Dentist",
      description: "Gate code 4411",
      attendees: ["priya@example.test"],
    }),
  ).toBe("Dentist");
  expect(named("cal", "GOOGLECALENDAR_PATCH_EVENT", {}, { response_data: { summary: "Dentist" } })).toBe("Dentist");
  expect(named("cal", "GOOGLECALENDAR_CREATE_EVENT", { summary: "Lunch with priya@example.test" })).toBeUndefined();
  expect(named("notion", "NOTION_CREATE_NOTION_PAGE", { title: "Laptop stands", markdown: "Private" })).toBe(
    "Laptop stands",
  );
  expect(
    named("github", "GITHUB_CREATE_AN_ISSUE", { owner: "someone", repo: "chitti", title: "Crash", body: "x" }),
  ).toBe("chitti");
});

test("a custom server's tool keeps nothing, even with a known name", () => {
  expect(
    accountSubject({ app: "mcp.notes", method: "NOTION_CREATE_NOTION_PAGE" }, { title: "Laptop stands" }),
  ).toBeUndefined();
});

test("odd arguments and results never throw", () => {
  for (const odd of [null, 7, "text", [], { files: "x" }, { files: null }, { response_data: null }]) {
    expect(accountSubject({ app: "drive", method: "GOOGLEDRIVE_FIND_FILE" }, {}, odd)).toBeUndefined();
    expect(accountSubject({ app: "drive", method: "GOOGLEDRIVE_DOWNLOAD_FILE" }, {}, odd)).toBeUndefined();
    expect(accountSubject({ app: "drive", method: "constructor" }, {}, odd)).toBeUndefined();
  }
});
