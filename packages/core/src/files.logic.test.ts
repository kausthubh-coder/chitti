import { expect, test } from "bun:test";
import {
  fileGroup,
  filesIn,
  filesShown,
  fileType,
  fileUrl,
  formatBytes,
  pictureUrl,
  previewable,
  thumbnailed,
} from "./files.logic.ts";
import { pageOf } from "./markdown.logic.ts";
import type { ChatItem, DynamicCard } from "./protocol.ts";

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

test("the files a chat showed come out once each, newest first, with who shared them first", () => {
  const base = { botId: "research" };
  const card: DynamicCard = {
    type: "dynamic",
    title: "Stands",
    submit: "Send",
    dismiss: "Not now",
    blocks: [
      { type: "image", url: "page:shots/stand.png", alt: "A stand" },
      { type: "text", text: "Read [the notes](page:notes.md)" },
      { type: "links", links: [{ label: "Shop", url: "https://example.com/a.pdf" }] },
    ],
  };
  const items: ChatItem[] = [
    { ...base, kind: "user", id: "1", at: 1, text: "", attachments: [{ path: "files/desk.jpg" }] },
    {
      ...base,
      kind: "user",
      id: "2",
      at: 2,
      text: "",
      attachments: [{ path: "files/voice.m4a" }],
      voiceNote: { path: "files/voice.m4a", ms: 1000, wave: [0] },
    },
    {
      ...base,
      kind: "bot",
      id: "3",
      at: 3,
      harness: null,
      text: "[Report](page:stands.html) and [sheet](page:prices.csv), from `scripts/fetch.py`",
    },
    {
      ...base,
      kind: "steps",
      id: "4",
      at: 4,
      open: false,
      steps: [{ kind: "tool", title: "[x](page:scripts/fetch.py)" }],
    },
    { ...base, kind: "card", id: "5", at: 5, card, answer: null },
    { ...base, kind: "bot", id: "6", at: 6, harness: null, text: "Your photo again: [desk](page:files/desk.jpg)" },
    { ...base, kind: "bot", id: "7", at: 7, harness: null, text: "[no](page:../other/a.pdf) [env](page:.env)" },
  ];
  expect(filesShown(items)).toEqual([
    { path: "files/desk.jpg", itemId: "6", at: 6, mine: true },
    { path: "notes.md", itemId: "5", at: 5, mine: false },
    { path: "shots/stand.png", itemId: "5", at: 5, mine: false },
    { path: "stands.html", itemId: "3", at: 3, mine: false },
    { path: "prices.csv", itemId: "3", at: 3, mine: false },
  ]);
});

test("files sort into pages, images and documents, and the rest show only under All", () => {
  expect(["a.html", "a.heic", "a.pdf", "a.pptx", "a.csv", "a.md"].map(fileGroup)).toEqual([
    "page",
    "image",
    "document",
    "document",
    "document",
    "document",
  ]);
  expect(["a.mp4", "a.mp3", "a.zip", "a.ttf", "a.exe"].map(fileGroup)).toEqual([null, null, null, null, null]);
});
