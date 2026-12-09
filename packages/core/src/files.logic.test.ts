import { expect, test } from "bun:test";
import { fileType, fileUrl, filesIn, formatBytes, previewable, thumbnailed } from "./files.logic.ts";
import { pageOf } from "./markdown.logic.ts";

test("a file's type comes from its extension, case-insensitively", () => {
  expect(fileType("courses/csc281/Greenhollow - Final.PPTX")).toEqual({
    kind: "slides",
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    label: "PowerPoint",
  });
  expect(fileType("clips/gameplay.mp4")?.kind).toBe("video");
  expect(fileType("notes/week.html")?.kind).toBe("page");
  expect(fileType("Makefile")).toBeNull();
  expect(fileType("secrets.env")).toBeNull();
});

test("office files get a converted preview, videos and pdfs only a thumbnail", () => {
  expect(previewable("slides")).toBe(true);
  expect(previewable("pdf")).toBe(false);
  expect(thumbnailed("pdf")).toBe(true);
  expect(thumbnailed("video")).toBe(true);
  expect(thumbnailed("image")).toBe(false);
});

test("sizes read the way Finder shows them", () => {
  expect(formatBytes(512)).toBe("512 B");
  expect(formatBytes(8_700_000)).toBe("8.7 MB");
  expect(formatBytes(245_000)).toBe("245 KB");
  expect(formatBytes(1_200_000_000)).toBe("1.2 GB");
});

test("a page link with escaped spaces names the real file", () => {
  expect(pageOf("page:final-slides/Greenhollow%20-%20Final.pptx")).toBe("final-slides/Greenhollow - Final.pptx");
  expect(pageOf("page:%2e%2e/school/notes.html")).toBeNull();
  expect(pageOf("page:a//b.png")).toBeNull();
  expect(fileUrl("school", "final-slides/Greenhollow - Final.pptx")).toBe(
    "/api/bots/school/page/final-slides/Greenhollow%20-%20Final.pptx",
  );
  expect(fileUrl("school", "a/b.mp4", true)).toBe("/api/bots/school/page/a/b.mp4?download=1");
});

test("files linked in a message come out once each, pages left out", () => {
  const text = [
    "1. Download the file: [Greenhollow.pptx](page:final/Greenhollow%20Deck.pptx) (8.7 MB).",
    "Previews: [slide 1](page:final/slide1.png), [slide 2](page:final/slide2.png), [deck](page:final/Greenhollow%20Deck.pptx)",
    "[Full report](page:checks/2026-12-08.html) and [Moodle](https://moodle.example.edu)",
  ].join("\n");
  expect(filesIn(text)).toEqual(["final/Greenhollow Deck.pptx", "final/slide1.png", "final/slide2.png"]);
});
