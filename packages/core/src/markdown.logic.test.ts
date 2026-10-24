import { expect, test } from "bun:test";
import { blocks } from "./markdown.logic.ts";

test("bot replies keep paragraphs, line breaks, lists and links", () => {
  expect(blocks("Dear Professor Lee, thanks.\n\nBest,\nKausthubh")).toEqual([
    { t: "p", lines: [[{ t: "text", v: "Dear Professor Lee, thanks." }]] },
    { t: "p", lines: [[{ t: "text", v: "Best," }], [{ t: "text", v: "Kausthubh" }]] },
  ]);
  expect(blocks("Picks:\n- **Nulaxy C1**, $29\n- see https://rtings.com/x")).toEqual([
    { t: "p", lines: [[{ t: "text", v: "Picks:" }]] },
    {
      t: "ul",
      items: [
        [
          { t: "b", v: "Nulaxy C1" },
          { t: "text", v: ", $29" },
        ],
        [
          { t: "text", v: "see " },
          { t: "link", v: "rtings.com/x", href: "https://rtings.com/x" },
        ],
      ],
    },
  ]);
});
