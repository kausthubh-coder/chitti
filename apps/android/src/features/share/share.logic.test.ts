import { expect, test } from "bun:test";
import { draftWith, fileNames, sharedText } from "./share.logic";

const file = (name: string) => ({ name, uri: `content://photos/${name}`, image: false });

test("a shared link keeps the page's title, once", () => {
  expect(sharedText({ title: "Design engineer", text: "https://jobs.example/1" })).toBe(
    "Design engineer\nhttps://jobs.example/1",
  );
  expect(sharedText({ title: "Design engineer", text: "Design engineer https://jobs.example/1" })).toBe(
    "Design engineer https://jobs.example/1",
  );
  expect(sharedText({ title: "IMG_2041", text: "" })).toBe("");
});

test("sharing into a chat keeps what was already typed there", () => {
  expect(draftWith("Look at this ", { title: "", text: "https://jobs.example/1" })).toBe(
    "Look at this\nhttps://jobs.example/1",
  );
  expect(draftWith("", { title: "", text: "https://jobs.example/1" })).toBe("https://jobs.example/1");
  expect(draftWith("Two photos", { title: "", text: "" })).toBe("Two photos");
});

test("many files are named by the first and a count", () => {
  expect(fileNames([file("a.pdf")])).toBe("a.pdf");
  expect(fileNames([file("a.pdf"), file("b.jpg")])).toBe("a.pdf and b.jpg");
  expect(fileNames([file("a.pdf"), file("b.jpg"), file("c.mp4")])).toBe("a.pdf and 2 more");
});
