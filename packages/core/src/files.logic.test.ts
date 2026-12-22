import { expect, test } from "bun:test";
import { filesIn, fileType, fileUrl, formatBytes, pictureUrl, previewable, thumbnailed } from "./files.logic.ts";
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

const typeOf = (path: string) => {
  const type = fileType(path);
  if (!type) throw new Error(`no type for ${path}`);
  return type;
};

test("office files get a converted preview, videos and pdfs only a thumbnail", () => {
  expect(previewable(typeOf("deck.pptx"))).toBe(true);
  expect(previewable(typeOf("report.pdf"))).toBe(false);
  expect(thumbnailed(typeOf("report.pdf"))).toBe(true);
  expect(thumbnailed(typeOf("clip.mp4"))).toBe(true);
  expect(thumbnailed(typeOf("shot.png"))).toBe(false);
});

test("code, photos browsers can't draw, fonts and archives all open in the viewer", () => {
  expect(fileType("bots/infra/deploy.py")).toEqual({
    kind: "text",
    mime: "text/plain; charset=utf-8",
    label: "Python",
  });
  expect(fileType("specs/Handoff.tla")?.label).toBe("TLA+");
  expect(fileType("src/App.tsx")?.kind).toBe("text");
  expect(fileType("photos/IMG_0042.HEIC")).toEqual({
    kind: "image",
    mime: "image/heic",
    label: "HEIC photo",
    convert: true,
  });
  expect(previewable(typeOf("IMG_0042.heic"))).toBe(true);
  expect(thumbnailed(typeOf("IMG_0042.heic"))).toBe(true);
  expect(previewable(typeOf("Inter.woff2"))).toBe(true);
  expect(thumbnailed(typeOf("Inter.ttf"))).toBe(true);
  expect(previewable(typeOf("letter.odt"))).toBe(true);
  expect(previewable(typeOf("backup.tar.gz"))).toBe(true);
  expect(thumbnailed(typeOf("backup.7z"))).toBe(false);
  expect(fileType("song.flac")?.kind).toBe("audio");
  expect(fileType("setup.exe")).toBeNull();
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

test("a picture is the photo itself, or a thumbnail when the phone can't draw the file", () => {
  expect(pictureUrl("inbox", "files/18.png")).toBe("/api/bots/inbox/page/files/18.png");
  expect(pictureUrl("inbox", "files/beach day.heic")).toBe("/api/bots/inbox/thumb/files/beach%20day.heic");
  expect(pictureUrl("inbox", "tour.mp4")).toBe("/api/bots/inbox/thumb/tour.mp4");
});
