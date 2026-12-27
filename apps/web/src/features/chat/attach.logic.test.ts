import { expect, test } from "bun:test";
import { pastedFiles } from "./attach.logic";

const at = new Date(2026, 11, 26, 9, 5, 7);
const file = (name: string, type: string) => new File(["x"], name, { type });
const names = (files: File[], text = "") => pastedFiles(files, text, at).map(({ name }) => name);

test("a pasted screenshot is named for when it was taken", () => {
  expect(names([file("image.png", "image/png")])).toEqual(["screenshot-20261226-090507.png"]);
  expect(names([file("image.png", "image/png"), file("", "image/jpeg")])).toEqual([
    "screenshot-20261226-090507.png",
    "screenshot-20261226-090507-2.jpg",
  ]);
});

test("files copied in Finder or Explorer keep their names, whatever their type", () => {
  expect(names([file("lease.pdf", "application/pdf")], "lease.pdf")).toEqual(["lease.pdf"]);
  expect(names([file("a.zip", ""), file("b.jpg", "image/jpeg")])).toEqual(["a.zip", "b.jpg"]);
  expect(names([file("image.png", "image/png")], "image.png")).toEqual(["screenshot-20261226-090507.png"]);
});

test("text copied from Word or Excel pastes as text, not as the picture that comes with it", () => {
  expect(names([file("image.png", "image/png")], "Rent\t1200\nPower\t85")).toEqual([]);
});
