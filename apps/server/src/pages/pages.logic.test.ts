import { expect, test } from "bun:test";
import { ancestors, lockedUntil, pagePath, pageType, uploadPath } from "./pages.logic.ts";

test("page paths stay inside the bot folder and skip hidden folders", () => {
  expect(pagePath("lessons/hashing.html")).toBe("lessons/hashing.html");
  expect(pagePath("lessons%2Fsplay%20trees.html")).toBe("lessons/splay trees.html");
  expect(pagePath("../secrets/x.html")).toBeNull();
  expect(pagePath(".agents/skills/x/SKILL.md")).toBeNull();
  expect(pagePath("%E0%A4%A")).toBeNull();
  expect(pageType("a/b.HTML")).toBe("text/html; charset=utf-8");
  expect(pageType("notes.exe")).toBeNull();
});

test("a reserved practice form stays locked until its day, then opens", () => {
  const reserved = [{ path: "courses/csc316/exam2/reserved/", from: "2026-11-01" }];
  const form = "courses/csc316/exam2/reserved/form-h.html";
  expect(lockedUntil(form, reserved, new Date(2026, 9, 31, 23, 59))).toBe("2026-11-01");
  expect(lockedUntil(form, reserved, new Date(2026, 10, 1, 0, 1))).toBeNull();
  expect(lockedUntil("courses/csc316/exam2/topic-practice-index.html", reserved, new Date(2026, 9, 24))).toBeNull();
  expect(lockedUntil("courses/csc316/exam2/reserved", reserved, new Date(2026, 9, 24))).toBe("2026-11-01");
});

test("uploads land in files/ unless they name a folder path", () => {
  const empty = () => false;
  expect(uploadPath("report.pdf", empty)).toBe("files/report.pdf");
  expect(uploadPath("courses/csc230/exam2/LEARNING_PROGRESS.md", empty)).toBe(
    "courses/csc230/exam2/LEARNING_PROGRESS.md",
  );
  expect(uploadPath("../../etc/passwd", empty)).toBe("etc/passwd");
  expect(uploadPath(".claude/settings.json", empty)).toBe("files/settings.json");
  expect(uploadPath("", empty)).toBe("files/file");
});

test("a file dropped in files/ never replaces one already there; a folder path still does", () => {
  const taken = new Set(["files/image.png", "files/image-2.png", "files/README", "notes/plan.md"]);
  const has = (path: string) => taken.has(path);
  expect(uploadPath("image.png", has)).toBe("files/image-3.png");
  expect(uploadPath("README", has)).toBe("files/README-2");
  expect(uploadPath("notes/plan.md", has)).toBe("notes/plan.md");
});

test("a page's folders are checked from the top down for an OPENS date", () => {
  expect(ancestors("courses/csc316/exam2/reserved/form-h.html")).toEqual([
    "courses",
    "courses/csc316",
    "courses/csc316/exam2",
    "courses/csc316/exam2/reserved",
  ]);
  expect(ancestors("index.html")).toEqual([]);
});
