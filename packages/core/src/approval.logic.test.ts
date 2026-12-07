import { expect, test } from "bun:test";
import { approvalFlag, isMeetingApproval, meetLink, shortLink } from "./approval.logic.ts";
import type { ApprovalCard } from "./protocol.ts";

const meetCard: ApprovalCard = {
  type: "approval",
  title: "Join Google Meet and take notes?",
  action: "submit",
  answerOnCard: true,
  rows: [
    ["Meeting", "https://meet.google.com/abc-defg-hij"],
    ["Guest name", "Kausthubh's notes"],
  ],
  confirm: "Ask to join",
  decline: "Don't join",
};

test("a Meet room link gives its code", () => {
  expect(meetLink("https://meet.google.com/abc-defg-hij")).toEqual({
    href: "https://meet.google.com/abc-defg-hij",
    code: "abc-defg-hij",
  });
  expect(meetLink("https://meet.google.com/ABC-DEFG-HIJ?authuser=1")?.code).toBe("abc-defg-hij");
  expect(meetLink("https://meet.google.com/landing")).toBeNull();
  expect(meetLink("https://evil.example/meet.google.com/abc-defg-hij")).toBeNull();
});

test("a link row reads without its scheme", () => {
  expect(shortLink("https://www.example.com/a/b/")).toEqual({
    href: "https://www.example.com/a/b/",
    text: "example.com/a/b",
  });
  expect(shortLink("https://example.com")).toEqual({ href: "https://example.com/", text: "example.com" });
  expect(shortLink("Visa ending 4242")).toBeNull();
  expect(shortLink("javascript:alert(1)")).toBeNull();
});

test("a submit card for a Meet room asks to join", () => {
  expect(isMeetingApproval(meetCard)).toBe(true);
  expect(approvalFlag(meetCard)).toBe("Approve to join");
  const form = { ...meetCard, rows: [["Form", "https://forms.gle/x"]] as [string, string][] };
  expect(isMeetingApproval(form)).toBe(false);
  expect(approvalFlag(form)).toBe("Approve to submit");
  expect(approvalFlag({ ...meetCard, action: "pay" })).toBe("Approve to pay");
});
