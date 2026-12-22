import { expect, test } from "bun:test";
import {
  blocks,
  columnFloors,
  columnWidths,
  inline,
  pageOf,
  plainLine,
  plainMarkdown,
  tableText,
} from "./markdown.logic.ts";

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
          { t: "b", c: [{ t: "text", v: "Nulaxy C1" }] },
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

test("a link inside bold stays a link", () => {
  expect(blocks("I'd get the **[Punk Rope](https://www.punkrope.com/p)**. It's **$17.99**.")).toEqual([
    {
      t: "p",
      lines: [
        [
          { t: "text", v: "I'd get the " },
          { t: "b", c: [{ t: "link", v: "Punk Rope", href: "https://www.punkrope.com/p" }] },
          { t: "text", v: ". It's " },
          { t: "b", c: [{ t: "text", v: "$17.99" }] },
          { t: "text", v: "." },
        ],
      ],
    },
  ]);
});

test("headings, quotes, rules and strikethrough", () => {
  expect(blocks("## Top picks\n> Prices from today\n\n---\n~~$30~~ $24")).toEqual([
    { t: "h", level: 2, c: [{ t: "text", v: "Top picks" }] },
    { t: "quote", lines: [[{ t: "text", v: "Prices from today" }]] },
    { t: "hr" },
    {
      t: "p",
      lines: [
        [
          { t: "s", c: [{ t: "text", v: "$30" }] },
          { t: "text", v: " $24" },
        ],
      ],
    },
  ]);
});

test("a comparison table keeps its header and rows", () => {
  expect(blocks("| Rope | Price |\n| --- | ---: |\n| **Boxer** | $23.99 |\n| RDX C2 | $15.99 |")).toEqual([
    {
      t: "table",
      head: [[{ t: "text", v: "Rope" }], [{ t: "text", v: "Price" }]],
      align: [null, "right"],
      rows: [
        [[{ t: "b", c: [{ t: "text", v: "Boxer" }] }], [{ t: "text", v: "$23.99" }]],
        [[{ t: "text", v: "RDX C2" }], [{ t: "text", v: "$15.99" }]],
      ],
    },
  ]);
});

test("a page: link to a lesson in the bot's folder stays a link, and only folder paths count as pages", () => {
  expect(inline("Open [Splay rotations](page:lessons/csc316/splay.html) now")).toEqual([
    { t: "text", v: "Open " },
    { t: "link", v: "Splay rotations", href: "page:lessons/csc316/splay.html" },
    { t: "text", v: " now" },
  ]);
  expect(pageOf("page:lessons/csc316/splay.html")).toBe("lessons/csc316/splay.html");
  expect(pageOf("page:../school/notes.html")).toBeNull();
  expect(pageOf("https://example.com/x.html")).toBeNull();
});

test("a link to Chitti's own api stays a link", () => {
  expect(inline("[Sign in to kriyan](/api/kriyan/connect) now")).toEqual([
    { t: "link", v: "Sign in to kriyan", href: "/api/kriyan/connect" },
    { t: "text", v: " now" },
  ]);
});

test("a preview line shows the words, not the Markdown", () => {
  expect(plainLine("I'd get the **[Elite Jumps 6mm PVC rope — $23.99](https://www.amazon.com/dp/B09N6GJPBJ).**")).toBe(
    "I'd get the Elite Jumps 6mm PVC rope — $23.99.",
  );
  expect(plainLine("\n## Top picks\n- second")).toBe("Top picks");
  expect(plainLine("- **Boxer**, `5mm` rope")).toBe("Boxer, 5mm rope");
});

test("every row of a table gets the same column widths, sized by the longest cell and capped", () => {
  const [table] = blocks(
    "| Keyboard | Price |\n|---|---|\n| [NuPhy Node75 Blush Max](https://a.com) | $84.96 |\n| Keychron K2 Silent Red, Mac keycaps in the box | $84.99 |",
  );
  if (table?.t !== "table") throw new Error("expected a table");
  expect(columnWidths(table, { perChar: 8, padding: 12, min: 72, max: 220 })).toEqual([220, 72]);
  const [short] = blocks("| A | Price |\n|---|---|\n| x | $12345678 |");
  if (short?.t !== "table") throw new Error("expected a table");
  expect(columnWidths(short, { perChar: 8, padding: 12, min: 72, max: 220 })).toEqual([72, 84]);
});

test("a shrinking table column keeps its longest word whole, up to a limit", () => {
  const [table] = blocks("| | Lunch | Link |\n|---|---|---|\n| Mon | Chicken rice bowl | https://example.com/menu |");
  if (table?.t !== "table") throw new Error("expected a table");
  expect(columnFloors(table, { perChar: 7, padding: 10, max: 72 })).toEqual([31, 59, 72]);
});

test("a partial long fence keeps a shorter fence and a language hint", () => {
  expect(blocks("  ````ts title=sample\nlet port=1;\n```\n\nend")).toEqual([
    { t: "pre", language: "ts", v: "let port=1;\n```\n\nend" },
  ]);
  expect(blocks("~~~c++\na < b\n~~~\nDone")).toEqual([
    { t: "pre", language: "c++", v: "a < b" },
    { t: "p", lines: [[{ t: "text", v: "Done" }]] },
  ]);
  expect(blocks("```\n# not a heading\n```")).toEqual([{ t: "pre", v: "# not a heading" }]);
});

test("task marks survive copying and mixed lists keep their original bullets", () => {
  const md = "- [x] **Done**\n- [ ] Verify\n- Note\n\n7. Resume\n8. Finish";
  expect(blocks(md)).toMatchObject([
    { t: "ul", checks: [true, false, null] },
    { t: "ol", start: 7 },
  ]);
  expect(plainMarkdown(md)).toBe("[x] Done\n[ ] Verify\nNote\nResume\nFinish");
});

test("unframed tables preserve escaped pipes and copy visual columns as TSV", () => {
  const [first, next] = blocks("Event | Value\n --- | ---: \n**Train** | `x|y`\nA\\|B | 7\nOther | detail | more");
  expect(first?.t).toBe("table");
  if (first?.t !== "table") throw Error("Expected a table");
  expect(first.align).toEqual([null, "right"]);
  expect(tableText(first)).toBe("Event\tValue\nTrain\tx|y\nA|B\t7");
  expect(next).toEqual({ t: "p", lines: [[{ t: "text", v: "Other | detail | more" }]] });
  expect(blocks("One or | another\n---").map((b) => b.t)).toEqual(["p", "hr"]);
});
test("balanced link targets keep parentheses and leave trailing punctuation outside", () => {
  expect(inline("(https://example.com/test_(doc)).")).toEqual([
    { t: "text", v: "(" },
    { t: "link", v: "example.com/test_(doc)", href: "https://example.com/test_(doc)" },
    { t: "text", v: ")." },
  ]);
  expect(inline("[Docs](https://example.com/test_(v2))")).toEqual([
    { t: "link", v: "Docs", href: "https://example.com/test_(v2)" },
  ]);
  expect(inline("https://example.org/hi, ok")).toEqual([
    { t: "link", v: "example.org/hi", href: "https://example.org/hi" },
    { t: "text", v: ", ok" },
  ]);
});
