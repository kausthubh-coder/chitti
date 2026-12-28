import { expect, test } from "bun:test";
import { numbered, originOf, safeFileName } from "./downloads.logic.ts";

test("a site can't choose where its download lands or hide it", () => {
  expect(safeFileName("../../.ssh/config")).toBe("config");
  expect(safeFileName("..\\..\\run.bat")).toBe("run.bat");
  expect(safeFileName(".zshrc")).toBe("zshrc");
  expect(safeFileName('a:b*"c".pdf')).toBe("a b c .pdf");
  expect(safeFileName("..")).toBe("download");
  expect(safeFileName(`${"x".repeat(300)}.pdf`)).toBe(`${"x".repeat(176)}.pdf`);
});

test("a second file with the same name gets a number before its extension", () => {
  expect([1, 2, 3].map((copy) => numbered("offer.pdf", copy))).toEqual(["offer.pdf", "offer (2).pdf", "offer (3).pdf"]);
  expect(numbered("LICENSE", 2)).toBe("LICENSE (2)");
});

test("a download made on the page belongs to the page's site", () => {
  expect(originOf("https://cdn.example/a.pdf", "https://school.example/")).toBe("https://cdn.example");
  expect(originOf("blob:https://school.example/1", "https://other.example/")).toBe("https://school.example");
  expect(originOf("data:text/csv,a", "https://school.example/x")).toBe("https://school.example");
  expect(originOf("data:text/csv,a", "about:blank")).toBeNull();
});
