import { expect, test } from "bun:test";
import { ruleFor, toolGroup } from "./rules.logic.ts";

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
  expect(ruleFor({ rules: { "gmail:send": "allow" } }, "gmail", "send")).toBe("allow");
});
