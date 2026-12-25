import { expect, test } from "bun:test";
import type { Rule, RuleSays, RunOrigin } from "@chitti/core/protocol";
import { type ActKind, decide, saysFor } from "@chitti/core/rules.logic";
import { appRule } from "@chitti/core/testRules";
import { mcpToolKinds, toolKinds } from "./toolKinds.logic.ts";

test("tools sort into read, write, send and delete by what they do", () => {
  expect(toolKinds("gmail/school/GMAIL_FETCH_EMAILS")).toEqual(["read"]);
  expect(toolKinds("gmail/school/GMAIL_CREATE_EMAIL_DRAFT")).toEqual(["edit"]);
  expect(toolKinds("gmail/school/GMAIL_SEND_EMAIL")).toEqual(["send"]);
  expect(toolKinds("gmail/school/GMAIL_TRASH_MESSAGE")).toEqual(["delete"]);
  expect(toolKinds("github/main/GITHUB_CREATE_A_PULL_REQUEST")).toEqual(["edit"]);
  expect(toolKinds("github/main/GITHUB_MERGE_PULL_REQUEST")).toEqual(["merge"]);
  expect(toolKinds("notion/main/NOTION_SEARCH")).toEqual(["read"]);
});

test("batch tools and read tools sort by the verb in the slug", () => {
  expect(toolKinds("GMAIL_GET_PROFILE")).toEqual(["read"]);
  expect(toolKinds("GMAIL_BATCH_DELETE_MESSAGES")).toEqual(["delete"]);
  expect(toolKinds("GMAIL_BATCH_MODIFY_MESSAGES")).toEqual(["edit"]);
  expect(toolKinds("GMAIL_OBLITERATE_KEY_PAIR")).toEqual(["delete"]);
  expect(toolKinds("GMAIL_IMPORT_MESSAGE")).toEqual(["edit"]);
  expect(toolKinds("GMAIL_LIST_SEND_AS")).toEqual(["read"]);
  expect(toolKinds("GMAIL_SEND_DRAFT")).toEqual(["send"]);
  expect(toolKinds("GOOGLEDRIVE_EMPTY_TRASH")).toEqual(["delete"]);
  expect(toolKinds("GOOGLEDRIVE_COPY_FILE")).toEqual(["edit"]);
  expect(toolKinds("GOOGLECALENDAR_QUICK_ADD_EVENT")).toEqual(["edit"]);
});

test("changing who can see a calendar or file counts as sending", () => {
  expect(toolKinds("GOOGLECALENDAR_INSERT_ACL_RULE")).toEqual(["send"]);
  expect(toolKinds("GOOGLECALENDAR_PATCH_ACL_RULE")).toEqual(["send"]);
  expect(toolKinds("GOOGLECALENDAR_GET_ACL_RULE")).toEqual(["read"]);
  expect(toolKinds("GOOGLEDRIVE_CREATE_PERMISSION")).toEqual(["send"]);
  expect(toolKinds("GOOGLEDRIVE_LIST_PERMISSIONS")).toEqual(["read"]);
});

test("unknown verbs and a mutation with a read-like label do not count as reads", () => {
  expect(toolKinds("GOOGLECALENDAR_STOP_CHANNEL")).toEqual(["edit"]);
  expect(toolKinds("GMAIL_WATCH_MAILBOX")).toEqual(["edit"]);
  expect(toolKinds("SLACK_FROBNICATE")).toEqual(["edit"]);
  expect(toolKinds("NOTION_GET_OR_CREATE_PAGE")).toEqual(["edit"]);
  expect(toolKinds("GITHUB_LIST_PULL_REQUEST_COMMENTS")).toEqual(["read"]);
});

test("sending asks and deleting is off until he changes it", () => {
  expect(saysFor({ rules: {} }, "gmail", "send")).toBe("asks");
  expect(saysFor({ rules: {} }, "gmail", "delete")).toBe("never");
});

const says = (tool: string, rules: ReturnType<typeof appRule>[] = [], origin: RunOrigin = { type: "chat" }) =>
  decide(Object.fromEntries(rules.map((rule) => [rule.id, rule])), {
    botId: "bot",
    kinds: toolKinds(tool),
    place: { app: "app", account: "main" },
    origin,
  }).says;

test.each([
  "gmail/school/GMAIL_SEND_EMAIL",
  "slack/work/SLACK_POST_MESSAGE",
  "stripe/main/STRIPE_PAY_INVOICE",
  "stripe/main/STRIPE_CREATE_PAYMENT_INTENT",
  "forms/school/FORMS_SUBMIT_ASSIGNMENT",
  "cf/main/CLOUDFLARE_EXECUTE",
  "posthog/main/POSTHOG_EXEC",
  "app/main/APP_RUN_CODE",
])("%s asks even when edits and deletes don't have to", (tool) => {
  expect(says(tool)).toBe("asks");
  expect(says(tool, [appRule("app", "edit", "does"), appRule("app", "delete", "does")])).toBe("asks");
});

test.each(["stripe/main/STRIPE_PAY_INVOICE", "stripe/main/STRIPE_CREATE_PAYMENT_INTENT"])(
  "%s asks whatever he saved",
  (tool) => {
    const kinds = ["read", "edit", "send", "post", "submit", "delete", "use", "other"] as const;
    expect(
      says(
        tool,
        kinds.map((kind) => appRule("app", kind, "does")),
      ),
    ).toBe("asks");
  },
);

test("named read tools can run without approval", () => {
  for (const tool of [
    "stripe/main/STRIPE_LIST_PAYMENT_INTENTS",
    "cf/main/CLOUDFLARE_LIST_ZONES",
    "posthog/main/POSTHOG_LIST_PROJECTS",
  ])
    expect(says(tool)).toBe("does");
});

test("a calendar change that emails the guests is a send as well as a delete", () => {
  const tool = "cal/school/GOOGLECALENDAR_DELETE_EVENT";
  expect(toolKinds(tool, { send_updates: "all" })).toEqual(["delete", "send"]);
  expect(toolKinds(tool, { send_updates: "none" })).toEqual(["delete"]);
});

test.each([
  ["STRIPE_CREATE_REFUND", ["pay"]],
  ["STRIPE_CREATE_PAYOUT", ["pay"]],
  ["STRIPE_CREATE_TRANSFER", ["pay"]],
  ["PAYPAL_TRANSFER_FUNDS", ["pay"]],
  ["STRIPE_PROCESS_REFUNDS", ["pay"]],
  ["STRIPE_PROCESS_PAYOUTS", ["pay"]],
  ["STRIPE_CANCEL_SUBSCRIPTION", ["delete"]],
  ["STRIPE_SCHEDULE_SUBSCRIPTION_CANCELLATION", ["delete"]],
] satisfies [string, ActKind[]][])("%s gets the kind its action requires", (tool, kinds) => {
  expect(toolKinds(tool)).toEqual(kinds);
});

test("an MCP refund counts as a payment", () => {
  expect(mcpToolKinds("createRefund", false)).toEqual(["pay"]);
});

test("canceling a calendar event counts as deleting", () => {
  const tool = "GOOGLECALENDAR_CANCEL_EVENT";
  expect(toolKinds(tool, { send_updates: "none" })).toEqual(["delete"]);
  expect(toolKinds(tool, { send_updates: "all" })).toEqual(["delete", "send"]);
});

test("issuing a refund asks when there are no saved rules", () => {
  expect(says("stripe/main/STRIPE_CREATE_REFUND")).toBe("asks");
});

const place = { app: "phone.messages" };
test.each([
  [{ type: "chat" }, "does", "send", "does"],
  [{ type: "card", cardId: "card" }, "does", "pay", "asks"],
  [{ type: "routine", routineId: "daily" }, "does", "pay", "asks"],
  [{ type: "signal", kind: "gmail", signalId: "mail" }, "does", "send", "asks"],
  [{ type: "handoff", fromBotId: "school" }, "does", "submit", "asks"],
  [{ type: "signal", kind: "phone", signalId: "notice" }, "does", "read", "asks"],
  [{ type: "routine", routineId: "daily" }, "asks", "other", "asks"],
  [{ type: "routine", routineId: "daily" }, "never", "send", "never"],
] satisfies [RunOrigin, RuleSays, ActKind, RuleSays][])(
  "who started the run decides whether a rule counts: %j, %s, %s",
  (origin, rule, kind, expected) => {
    const rules: Record<string, Rule> = kind === "pay" ? {} : { rule: appRule(place.app, kind, rule) };
    expect(decide(rules, { botId: "bot", kinds: [kind], place, origin }).says).toBe(expected);
  },
);
