import { expect, test } from "bun:test";
import { inline } from "@chitti/core/markdown.logic";
import { localImage, markdownImage } from "./pageImages.logic";

const page = new URL("https://chitti.test/api/bots/study/page/lessons/notes.html");

test("page images resolve inside the current bot and use the full preview for converted files", () => {
  expect(localImage("study", page, "./figures/Water%20level.png")).toBe(
    "/api/bots/study/page/lessons/figures/Water%20level.png",
  );
  expect(localImage("study", page, "../fall.HEIC")).toBe("/api/bots/study/preview/fall.HEIC");
  expect(localImage("study", page, "slope.svg", new URL("charts/", page))).toBe(
    "/api/bots/study/page/lessons/charts/slope.svg",
  );
  expect(localImage("study", page, "/api/bots/study/page/chart.jpg?download=1#x")).toBe(
    "/api/bots/study/page/chart.jpg",
  );
  expect(localImage("study", page, "data:image/png;base64,YWJj")).toBe("data:image/png;base64,YWJj");
});

test("a Page cannot supply a remote image URL, a different bot, or another API as an image", () => {
  for (const source of [
    "https://example.test/api/bots/study/page/chart.png",
    "//elsewhere.test/chart.png",
    "javascript:alert(1)",
    "data:text/html;base64,YWJj",
    "data:image/svg+xml;base64,YWJj",
    "/api/bots/study-other/page/chart.png",
    "/api/bots/study/preview/chart.png",
    "../../../school/page/chart.png",
    "subdir%2F..%2F..%2Fimage.png",
    "%2Eprivate/image.png",
    "bad%zz.png",
    "blank.html",
  ]) {
    expect(localImage("study", page, source)).toBeNull();
  }
  expect(localImage("study", page, "photo.png", new URL("https://elsewhere.test/"))).toBeNull();
});

test("Markdown image captions stay with their own line and alt text remains separate", () => {
  const photo = (text: string) => markdownImage("study", page, inline(text));
  expect(photo('![Western shore](shore.png "Late summer")')).toEqual({
    src: "/api/bots/study/page/lessons/shore.png",
    alt: "Western shore",
    caption: "Late summer",
  });
  expect(photo("![Western shore](page:lessons/shore.png)")).toEqual({
    src: "/api/bots/study/page/lessons/shore.png",
    alt: "Western shore",
    caption: undefined,
  });
  expect(photo("[Spring](page:lessons/shore.png)")).toEqual({
    src: "/api/bots/study/page/lessons/shore.png",
    alt: "Spring",
    caption: "Spring",
  });
  expect(photo("![Logo](https://elsewhere.test/logo.png)")).toBeNull();
  expect(photo("See [the photo](page:lessons/shore.png)")).toBeNull();
  expect(photo("![Photo](shore.png)[Details](page:notes.md)")).toBeNull();
  expect(photo("`![Code](shore.png)`")).toBeNull();
});
