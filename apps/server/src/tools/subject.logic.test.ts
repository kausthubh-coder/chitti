import { expect, test } from "bun:test";
import { SUBJECT_MAX } from "@chitti/core/protocol";
import { counted, safeName } from "./subject.logic.ts";

test("a plain title is kept on one line", () => {
  expect(safeName("  Lab 7\n handout.pdf ")).toBe("Lab 7 handout.pdf");
  expect(safeName("CSC316_Project_2_Final_Report_v3.docx")).toBe("CSC316_Project_2_Final_Report_v3.docx");
  expect(safeName("CSC 316 class, 2026-11-10")).toBe("CSC 316 class, 2026-11-10");
});

test("a long title is cut to the most a history row may hold", () => {
  const name = safeName(`Notes ${"on trees ".repeat(400)}`)!;
  expect(name).toHaveLength(SUBJECT_MAX);
  expect(name.endsWith("…")).toBe(true);
});

test.each([
  ["an address", "Lunch with priya@example.test"],
  ["a phone number", "Call +1 (919) 555-0142"],
  ["a code", "482913 for Duo"],
  ["a spaced code", "G 482 913"],
  ["a sign-in code message", "Your verification code"],
  ["a password", "wifi password hunter2"],
  ["a token", "ghp_abcdefghijklmnopqrstuvwxyz0123456789"],
  ["a long key", "key dGhpc2lzYXNlY3JldGtleTEyMw"],
  ["a link", "https://example.test/reset?t=abc"],
  ["only digits", "4242"],
  ["nothing", "  "],
])("a title holding %s is left out", (_, title) => {
  expect(safeName(title)).toBeUndefined();
});

test("anything but text or a list is left out", () => {
  for (const value of [undefined, null, 7, {}, ["Lab 7"]]) expect(safeName(value)).toBeUndefined();
  for (const value of [undefined, null, 7, "abc", { length: 3 }]) expect(counted(value, "file")).toBeUndefined();
});

test("a list is counted, never read", () => {
  expect(counted([], "file")).toBe("0 files");
  expect(counted(["secret"], "file")).toBe("1 file");
  expect(counted([1, 2, 3], "email thread")).toBe("3 email threads");
});
