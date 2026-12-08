import { expect, test } from "bun:test";
import { ruleFor, ruleForOrigin, toolGroup } from "./rules.logic.ts";

test("tools sort into read, write, send and delete by what they do", () => {
  expect(toolGroup("gmail.users.messages.list")).toBe("read");
  expect(toolGroup("gmail.users.drafts.create")).toBe("write");
  expect(toolGroup("gmail.users.messages.send")).toBe("send");
  expect(toolGroup("gmail.users.messages.trash")).toBe("delete");
  expect(toolGroup("github.create_pull_request")).toBe("write");
  expect(toolGroup("github.merge_pull_request")).toBe("send");
  expect(toolGroup("notion.search")).toBe("read");
});

test("Google's camelCase methods sort by the verb inside them", () => {
  const gmail = "tools.gmail.org.kausthubh.gmail.users";
  expect(toolGroup(`${gmail}.getProfile`)).toBe("read");
  expect(toolGroup(`${gmail}.messages.batchDelete`)).toBe("delete");
  expect(toolGroup(`${gmail}.messages.batchModify`)).toBe("write");
  expect(toolGroup(`${gmail}.settings.cse.keypairs.obliterate`)).toBe("delete");
  expect(toolGroup(`${gmail}.messages.import`)).toBe("write");
  expect(toolGroup(`${gmail}.settings.sendAs.list`)).toBe("read");
  expect(toolGroup(`${gmail}.drafts.send`)).toBe("send");
  expect(toolGroup("tools.drive.org.kausthubh.drive.files.emptyTrash")).toBe("delete");
  expect(toolGroup("tools.drive.org.kausthubh.drive.files.copy")).toBe("write");
  expect(toolGroup("tools.calendar.org.kausthubh.calendar.events.quickAdd")).toBe("write");
});

test("changing who can see a calendar or file counts as sending", () => {
  expect(toolGroup("tools.calendar.org.kausthubh.calendar.acl.insert")).toBe("send");
  expect(toolGroup("tools.calendar.org.kausthubh.calendar.acl.patch")).toBe("send");
  expect(toolGroup("tools.calendar.org.kausthubh.calendar.acl.get")).toBe("read");
  expect(toolGroup("tools.drive.org.kausthubh.drive.permissions.create")).toBe("send");
  expect(toolGroup("tools.drive.org.kausthubh.drive.permissions.list")).toBe("read");
});

test("a verb Chitti doesn't know is never treated as a read", () => {
  expect(toolGroup("tools.calendar.org.kausthubh.calendar.channels.stop")).toBe("write");
  expect(toolGroup("tools.gmail.org.kausthubh.gmail.users.watch")).toBe("write");
  expect(toolGroup("slack.frobnicate")).toBe("write");
});

test("sending asks and deleting is off until he changes it", () => {
  expect(ruleFor({ rules: {} }, "gmail", "send")).toBe("ask");
  expect(ruleFor({ rules: {} }, "gmail", "delete")).toBe("never");
});

test.each([
  "tools.gmail.org.school.gmail.users.messages.send",
  "tools.slack.org.work.postMessage",
  "tools.stripe.org.main.pay_invoice",
  "tools.stripe.org.main.create_payment_intent",
  "tools.forms.org.school.submit_assignment",
  "tools.cloudflare.org.main.execute",
  "tools.posthog.org.main.exec",
  "tools.custom.org.main.run_code",
])("%s always asks even with a saved rule", (tool) => {
  for (const action of ["allow", "ask", "never"] as const) {
    const rules = { "app:write": action, "app:send": action };
    expect(ruleFor({ rules }, "app", toolGroup(tool))).toBe("ask");
  }
});

test("named read tools can run without approval", () => {
  for (const tool of [
    "tools.stripe.org.main.list_payment_intents",
    "tools.cloudflare.org.main.list_zones",
    "tools.posthog.org.main.list_projects",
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
