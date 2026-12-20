import { expect, test } from "bun:test";
import { accountApprovalAction, isPlainRead, ruleFor, ruleForOrigin, toolGroup } from "./rules.logic.ts";

test("tools sort into read, write, send and delete by what they do", () => {
  expect(toolGroup("gmail/school/GMAIL_FETCH_EMAILS")).toBe("read");
  expect(toolGroup("gmail/school/GMAIL_CREATE_EMAIL_DRAFT")).toBe("write");
  expect(toolGroup("gmail/school/GMAIL_SEND_EMAIL")).toBe("send");
  expect(toolGroup("gmail/school/GMAIL_TRASH_MESSAGE")).toBe("delete");
  expect(toolGroup("github/main/GITHUB_CREATE_A_PULL_REQUEST")).toBe("write");
  expect(toolGroup("github/main/GITHUB_MERGE_PULL_REQUEST")).toBe("send");
  expect(accountApprovalAction("github/main/GITHUB_MERGE_PULL_REQUEST")).toBe("merge");
  expect(toolGroup("notion/main/NOTION_SEARCH")).toBe("read");
});

test("batch tools and read tools sort by the verb in the slug", () => {
  expect(toolGroup("GMAIL_GET_PROFILE")).toBe("read");
  expect(toolGroup("GMAIL_BATCH_DELETE_MESSAGES")).toBe("delete");
  expect(toolGroup("GMAIL_BATCH_MODIFY_MESSAGES")).toBe("write");
  expect(toolGroup("GMAIL_OBLITERATE_KEY_PAIR")).toBe("delete");
  expect(toolGroup("GMAIL_IMPORT_MESSAGE")).toBe("write");
  expect(toolGroup("GMAIL_LIST_SEND_AS")).toBe("read");
  expect(toolGroup("GMAIL_SEND_DRAFT")).toBe("send");
  expect(toolGroup("GOOGLEDRIVE_EMPTY_TRASH")).toBe("delete");
  expect(toolGroup("GOOGLEDRIVE_COPY_FILE")).toBe("write");
  expect(toolGroup("GOOGLECALENDAR_QUICK_ADD_EVENT")).toBe("write");
});

test("changing who can see a calendar or file counts as sending", () => {
  expect(toolGroup("GOOGLECALENDAR_INSERT_ACL_RULE")).toBe("send");
  expect(toolGroup("GOOGLECALENDAR_PATCH_ACL_RULE")).toBe("send");
  expect(toolGroup("GOOGLECALENDAR_GET_ACL_RULE")).toBe("read");
  expect(toolGroup("GOOGLEDRIVE_CREATE_PERMISSION")).toBe("send");
  expect(toolGroup("GOOGLEDRIVE_LIST_PERMISSIONS")).toBe("read");
});

test("unknown verbs and a mutation with a read-like label do not count as reads", () => {
  expect(toolGroup("GOOGLECALENDAR_STOP_CHANNEL")).toBe("write");
  expect(toolGroup("GMAIL_WATCH_MAILBOX")).toBe("write");
  expect(toolGroup("SLACK_FROBNICATE")).toBe("write");
  expect(isPlainRead("NOTION_GET_OR_CREATE_PAGE")).toBe(false);
  expect(isPlainRead("GITHUB_LIST_PULL_REQUEST_COMMENTS")).toBe(true);
});

test("sending asks and deleting is off until he changes it", () => {
  expect(ruleFor({ rules: {} }, "gmail", "send")).toBe("ask");
  expect(ruleFor({ rules: {} }, "gmail", "delete")).toBe("never");
});

test.each([
  "gmail/school/GMAIL_SEND_EMAIL",
  "slack/work/SLACK_POST_MESSAGE",
  "stripe/main/STRIPE_PAY_INVOICE",
  "stripe/main/STRIPE_CREATE_PAYMENT_INTENT",
  "forms/school/FORMS_SUBMIT_ASSIGNMENT",
  "cf/main/CLOUDFLARE_EXECUTE",
  "posthog/main/POSTHOG_EXEC",
  "app/main/APP_RUN_CODE",
])("%s always asks even with a saved rule", (tool) => {
  for (const action of ["allow", "ask", "never"] as const) {
    const rules = { "app:write": action, "app:send": action };
    expect(ruleFor({ rules }, "app", toolGroup(tool))).toBe("ask");
  }
});

test("named read tools can run without approval", () => {
  for (const tool of [
    "stripe/main/STRIPE_LIST_PAYMENT_INTENTS",
    "cf/main/CLOUDFLARE_LIST_ZONES",
    "posthog/main/POSTHOG_LIST_PROJECTS",
  ]) {
    expect(ruleFor({ rules: {} }, "app", toolGroup(tool))).toBe("allow");
  }
});

test.each([
  [{ type: "chat" }, "allow", "send", "allow"],
  [{ type: "card", cardId: "card" }, "allow", "pay", "allow"],
  [{ type: "routine", routineId: "daily" }, "allow", "pay", "ask"],
  [{ type: "signal", kind: "gmail", signalId: "mail" }, "allow", "send", "ask"],
  [{ type: "handoff", fromBotId: "school" }, "allow", "submit", "ask"],
  [{ type: "signal", kind: "phone", signalId: "notice" }, "allow", "phone", "ask"],
  [{ type: "signal", kind: "webhook", signalId: "hook" }, "allow", "mac-apps", "ask"],
  [{ type: "routine", routineId: "daily" }, "allow", "other", "allow"],
  [{ type: "routine", routineId: "daily" }, "ask", "other", "ask"],
  [{ type: "routine", routineId: "daily" }, "never", "send", "never"],
] satisfies [...Parameters<typeof ruleForOrigin>, ReturnType<typeof ruleForOrigin>][])(
  "run origin applies its approval floor to %j, %s, %s",
  (origin, rule, action, expected) => expect(ruleForOrigin(origin, rule, action)).toBe(expected),
);
