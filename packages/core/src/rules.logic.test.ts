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

test("sending asks and deleting is off until he changes it", () => {
  expect(ruleFor({ rules: {} }, "gmail", "send")).toBe("ask");
  expect(ruleFor({ rules: {} }, "gmail", "delete")).toBe("never");
  expect(ruleFor({ rules: { "gmail:send": "allow" } }, "gmail", "send")).toBe("allow");
});
