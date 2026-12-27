import { expect, test } from "bun:test";
import { columnWidths, startsAtTop, trendPoints } from "./customCard.logic.ts";
import { blockText, cardProblem, drawnBlocks, forEveryApp } from "./dynamicCard.logic.ts";
import { CustomBlock, CustomRow, DynamicCard } from "./protocol.ts";

const text = (words: string, size = "body", tone = "plain") => ({ type: "text", text: words, size, tone });
const column = (parts: unknown[], align = "start") => ({ parts, align });
const row = (columns: unknown[], more = {}) => ({ columns, ...more });
const card = (...rows: unknown[]) =>
  DynamicCard.parse({ type: "dynamic", title: "T", blocks: [{ type: "custom", rows }] });
const problem = (...rows: unknown[]) => cardProblem(card(...rows));

const job = row(
  [
    column([{ type: "icon", name: "briefcase" }]),
    column([text("Firmware intern", "title"), text("Acme Robotics, Raleigh", "small", "quiet")]),
    column([text("$38/hr"), { type: "badge", text: "New", tone: "good" }], "end"),
  ],
  { url: "https://jobs.example/1", style: "divided" },
);
const budget = row([column([{ type: "meter", label: "Spent", text: "$320 of $500", share: 0.64 }])]);

test("a well laid out card is accepted", () => {
  expect(problem(row([column([text("$180 left", "big"), text("5 days to go", "small", "quiet")])]), budget, job)).toBe(
    null,
  );
});

test("text takes the room; icons, badges and right-aligned prices keep their own width", () => {
  expect(columnWidths(CustomRow.parse(job))).toEqual(["hug", "fill", "hug"]);
  const hour = column([text("3 PM", "small"), { type: "icon", name: "rain" }], "center");
  expect(columnWidths(CustomRow.parse(row([hour, hour, hour])))).toEqual(["fill", "fill", "fill"]);
});

test("two teams start on the same line when only one has a badge; everything else is centered", () => {
  const team = (name: string, score: string, ...more: unknown[]) =>
    column([text(name, "title"), text(score, "big"), ...more], "center");
  const final = column([text("Final", "small", "quiet"), { type: "badge", text: "OT" }], "center");
  const game = row([team("Carolina", "4", { type: "badge", text: "Win", tone: "good" }), final, team("Boston", "3")]);
  expect(startsAtTop(CustomRow.parse(game))).toEqual([true, false, true]);
  expect(startsAtTop(CustomRow.parse(job))).toEqual([false, false, false]);
});

test("refuses layouts he couldn't read on his phone and says what to change", () => {
  expect(problem(row([column([text("Your package is almost there", "big")])]))).toBe(
    'Custom row 1: "Your package is almost there" is too long to be big. Keep big to a few characters, or make it a title.',
  );
  expect(problem(row([column([text("$1,234,567.89", "big")])]))).toBe(null);
  expect(problem(row([column([text("8888888888888888", "big")])]))).toContain("is too long to be big");
  const words = column([text("Extraordinarily")]);
  expect(problem(row([words, words, words, words]))).toBe(
    'Custom row 1: A word in "Extraordinarily" would break in the middle. Use fewer columns or shorter words.',
  );
  const long = "The old room has no working projector until the middle of January, so go to the new one";
  expect(problem(row([column([text(long)]), column([text("EB2 1025")])]))).toBe(
    `Custom row 1: "${long.slice(0, 40)}…" would run past 4 lines beside the other columns. Shorten it or give it its own row.`,
  );
  expect(problem(row([column([text(long)])]))).toBe(null);
  expect(problem(row([column([text("a")]), column([text("A price that is far too long to sit here")], "end")]))).toBe(
    "Custom row 1: the columns don't fit side by side on his phone. Use fewer columns or shorter words.",
  );
});

test("measures the letters, not how many there are", () => {
  const truck = column([{ type: "icon", name: "truck" }], "end");
  expect(problem(row([column([text("Out for delivery", "big")]), truck]))).toBe(null);
  expect(problem(row([column([text("WWWWWWWWWWW", "big")])]))).toContain("is too long to be big");
  const team = (name: string) => column([text(name, "title"), text("4", "big")], "center");
  expect(problem(row([team("Hurricanes"), column([text("Final", "small")], "center"), team("Boston")]))).toBe(null);
  const hour = (when: string) => column([text(when, "small")], "center");
  const hours = (when: string) => row([hour("Now"), hour("3 PM"), hour("6 PM"), hour(when)], { style: "panel" });
  expect(problem(hours("9 PM"))).toBe(null);
  expect(problem(hours("Tomorrow"))).toBe(
    'Custom row 1: A word in "Tomorrow" would break in the middle. Use fewer columns or shorter words.',
  );
  expect(problem(row([column([text("天気は雨です".repeat(3), "big")])]))).toContain("is too long to be big");
  expect(problem(row([column([text("ノースカロライナ州では午後三時から雨が降る見込みです")]), truck]))).toBe(null);
});

test("words joined by a slash can't share a line break", () => {
  const day = column([text("Mon", "small"), text("72°/54°")], "center");
  expect(problem(row([day, day, day, day, day]))).toBe(
    'Custom row 1: A word in "72°/54°" would break in the middle. Use fewer columns or shorter words.',
  );
  expect(problem(row([day, day, day]))).toBe(null);
});

test("stars and emoji are wider than letters", () => {
  const picture = column([{ type: "picture", url: "https://example.com/a.png", alt: "Food" }]);
  const place = (name: string, rating: string) =>
    problem(
      row([picture, column([text(name, "title")]), column([text(rating)], "end")], { url: "https://example.com" }),
    );
  expect(place("Commonwealth Kitchen", "⭐⭐⭐⭐⭐")).toBe(
    'Custom row 1: A word in "Commonwealth Kitchen" would break in the middle. Use fewer columns or shorter words.',
  );
  expect(place("Commonwealth Kitchen", "⭐ 4.8")).toBe(null);
  expect(problem(row([column([text("🎉".repeat(8), "big")])]))).toContain("is too long to be big");
});

test("a trend with its label is enough for a card", () => {
  expect(problem(row([column([{ type: "trend", label: "Daily spending", values: [12, 30, 8] }])]))).toBe(null);
});

test("splitting a card into two custom blocks doesn't get around its limits", () => {
  const two = (first: unknown, second: unknown) =>
    cardProblem(
      DynamicCard.parse({
        type: "dynamic",
        title: "T",
        blocks: [first, second].map((each) => ({ type: "custom", rows: [each] })),
      }),
    );
  const big = row([column([text("61°", "big")])]);
  expect(two(big, big)).toBe("Only one row can have big text, so he knows where to look first.");
  expect(two(big, job)).toBe(null);
});

test("one thing leads: a second row of big text or a second panel is refused", () => {
  const big = row([column([text("61°", "big")])]);
  expect(problem(big, big)).toBe("Only one row can have big text, so he knows where to look first.");
  const panel = row([column([text("Tip")])], { style: "panel" });
  expect(problem(panel, panel)).toBe("Only one row can be a panel. Use divided rows for a list.");
});

test("refuses a wall of text, a card with no words and files outside the bot's folder", () => {
  const wall = row([column([text("word ".repeat(47).trim())])]);
  expect(problem(wall, wall, wall, wall)).toBe(
    "That is 936 characters, too much to read on a card. Keep it under 900, or make a page with save_page.",
  );
  expect(problem(row([column([{ type: "icon", name: "sun" }])]))).toBe(
    "A custom block needs words, not only pictures.",
  );
  const picture = { type: "picture", url: "page:../me.png", alt: "Dana" };
  expect(problem(row([column([picture]), column([text("Dana")])]))).toBe(
    '"page:../me.png" isn\'t a file in your folder.',
  );
  expect(problem(row([column([text("Menu")])], { url: "Page:menu.pdf" }))).toBe(
    '"Page:menu.pdf" isn\'t a file in your folder.',
  );
});

test("the schema refuses colors, sizes and scripts the bot makes up", () => {
  const made = (part: unknown) => CustomBlock.safeParse({ type: "custom", rows: [row([column([part])])] }).success;
  expect(made({ type: "text", text: "Hi" })).toBe(true);
  expect(made({ type: "text", text: "Hi", color: "#eee" })).toBe(false);
  expect(made({ type: "text", text: "Hi", size: "tiny" })).toBe(false);
  expect(made({ type: "icon", name: "skull" })).toBe(false);
  expect(made({ type: "html", html: "<b>Hi</b>" })).toBe(false);
  expect(
    CustomRow.safeParse(row([column([{ type: "text", text: "Hi" }])], { url: "javascript:alert(1)" })).success,
  ).toBe(false);
});

test("an installed app that doesn't know the block gets its words and links", () => {
  const sent = forEveryApp(card(budget, job));
  expect(sent.blocks).toEqual([
    {
      type: "text",
      text: "Spent: $320 of $500\n\nFirmware intern, Acme Robotics, Raleigh · $38/hr, New https://jobs.example/1",
    },
  ]);
  expect(drawnBlocks(sent)).toEqual(card(budget, job).blocks);
  const trend = CustomBlock.parse({
    type: "custom",
    rows: [row([column([{ type: "trend", label: "Spending", values: [12, 30, 8] }])])],
  });
  expect(blockText(trend)).toBe("Spending: 12 to 8");
});

test("a trend line spans its box, high values up, and a flat one sits in the middle", () => {
  expect(trendPoints([0, 10, 5], 100, 40)).toEqual([
    [0, 40],
    [50, 0],
    [100, 20],
  ]);
  expect(trendPoints([3, 3, 3], 100, 40).map(([, y]) => y)).toEqual([20, 20, 20]);
});
