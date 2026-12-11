import { expect, test } from "bun:test";
import { blocks, columnWidths, inline, pageOf, plainLine } from "./markdown.logic.ts";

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
