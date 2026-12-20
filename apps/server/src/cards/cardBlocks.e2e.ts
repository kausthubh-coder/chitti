import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { answerLines } from "@chitti/core/dynamicCard.logic";
import { type ChatItemOf, DynamicCard, type EventBody } from "@chitti/core/protocol";
import { type Browser, chromium, firefox, type Page } from "playwright-core";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { seedLab } from "../seed/lab.ts";
import { answerForModel } from "./answers.logic.ts";

const port = Number(process.env.PORT);
if (!port || port === 4870) throw new Error("Use the worktree PORT from setup.");
if (!process.env.CHITTI_HOME || process.env.CHITTI_HOME.includes("/.chitti/"))
  throw new Error("Use the worktree CHITTI_HOME from setup.");
const evidence = resolve(".agents/reports/card-blocks");
mkdirSync(evidence, { recursive: true });

const now = Date.now();
const iso = (days: number) => {
  const date = new Date(now + days * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};
const longDate = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

const trip = DynamicCard.parse({
  type: "dynamic",
  title: "Lisbon after Christmas",
  blocks: [
    { type: "text", text: "Three flights fit your $500 cap. TAP is my pick." },
    {
      type: "ranked_choice",
      id: "flight",
      label: "Flight out",
      options: [
        {
          label: "TAP 218 · 9:05 AM",
          why: "Nonstop, cheapest, lands before dinner",
          facts: ["$412", "Nonstop", "7h 10m"],
        },
        { label: "United 64 · 6:40 PM", why: "Overnight, so you'd lose a day", facts: ["$468", "Nonstop", "6h 55m"] },
        { label: "Iberia 6252 · 1:15 PM", why: "One stop in Madrid", facts: ["$389", "1 stop", "10h 40m"] },
      ],
    },
    { type: "date_range", id: "stay", label: "Hotel nights", count: "nights", min: iso(0), max_length: 7 },
    { type: "time_input", id: "dinner", label: "Dinner on the first night", min: "18:00", max: "21:00", step: 30 },
  ],
  submit: "Send picks",
});

const plan = DynamicCard.parse({
  type: "dynamic",
  title: "Your Lisbon plan",
  blocks: [
    {
      type: "timeline",
      items: [
        {
          day: "Sat, Dec 26",
          when: "9:05 AM",
          title: "TAP 218 to Lisbon",
          note: "Terminal 4, seat 14C",
          state: "done",
        },
        { day: "Sat, Dec 26", when: "4:30 PM", title: "Check in at Memmo Alfama", state: "now" },
        { day: "Sat, Dec 26", when: "7:30 PM", title: "Dinner at Taberna da Rua", note: "Table for one" },
        { day: "Sun, Dec 27", when: "10:00 AM", title: "Tram 28 to Graça" },
        { day: "Sun, Dec 27", when: "1:00 PM", title: "Belém lunch", note: "Moved to Monday", state: "cancelled" },
      ],
    },
  ],
});

const changed = DynamicCard.parse({
  type: "dynamic",
  title: "TAP changed your flight",
  blocks: [
    {
      type: "changes",
      items: [
        { label: "Departure", before: "9:05 AM", after: "11:40 AM", note: "Same day, Dec 26" },
        { label: "Arrival", before: "9:15 PM", after: "11:50 PM" },
        { label: "Seat", before: "14C", after: "22A" },
        { label: "Meal", after: "Vegetarian" },
        { label: "Lounge pass", before: "Included" },
      ],
    },
    { type: "text", text: "Your hotel holds the room until midnight, so the late arrival is fine." },
  ],
});

const entry = DynamicCard.parse({
  type: "dynamic",
  title: "Portugal entry for a US passport",
  blocks: [
    {
      type: "findings",
      items: [
        {
          claim: "No visa for stays under 90 days",
          detail: "Within any 180-day window across the Schengen area.",
          confidence: "high",
          sources: [
            { label: "State Dept", url: "https://travel.state.gov/content/travel/en/international-travel.html" },
            { label: "EU travel", url: "https://www.schengenvisainfo.com/portugal-visa/" },
          ],
        },
        {
          claim: "ETIAS isn't required yet",
          detail: "The EU keeps moving the start date; check again a week before you fly.",
          confidence: "medium",
          sources: [{ label: "ETIAS", url: "https://travel-europe.europa.eu/etias_en" }],
        },
        {
          claim: "Passport should be valid 3 months past your return",
          confidence: "low",
          sources: [{ label: "Your notes", url: "page:notes/travel.md" }],
        },
      ],
    },
  ],
});

const jobs = DynamicCard.parse({
  type: "dynamic",
  title: "Internships closing this week",
  blocks: [
    {
      type: "ranked_choice",
      id: "role",
      label: "Apply to which first?",
      options: [
        {
          label: "Figma · Design Eng intern",
          why: "Best match for your portfolio",
          facts: ["$48/hr", "SF", "Due Fri"],
        },
        { label: "Linear · Product intern", why: "Remote, smaller team", facts: ["$42/hr", "Remote", "Due Sun"] },
      ],
    },
    { type: "time_input", id: "slot", label: "When should I hold 30 minutes for it?", required: false },
  ],
});

const pset = DynamicCard.parse({
  type: "dynamic",
  title: "Problem Set 5 progress",
  blocks: [
    {
      type: "checklist",
      items: [
        { label: "Download the PDF from Moodle", state: "done" },
        { label: "Questions 1 to 3", state: "done" },
        { label: "Question 4 graph", state: "doing", note: "Plotting the supply shift" },
        { label: "Question 5", state: "blocked", note: "Needs the lecture 9 slides; Moodle is down" },
        { label: "Bonus question", state: "skipped" },
        { label: "Upload and ask you before submitting", state: "todo" },
      ],
    },
  ],
});

const study = DynamicCard.parse({
  type: "dynamic",
  title: "Study block for the econ final",
  blocks: [
    { type: "date_range", id: "days", label: "Days to study", min: iso(0), max_length: 5 },
    { type: "time_input", id: "start", label: "Start time", min: "08:00", max: "12:00", step: 30 },
  ],
});
const studyValues = { days: [iso(2), iso(4)], start: "09:30" };

const card = (botId: string, id: string, minutes: number, c: DynamicCard): ChatItemOf<"card"> => ({
  kind: "card",
  id,
  botId,
  at: now - minutes * 60_000,
  card: c,
  answer: null,
  waiter: c.blocks.some((b) => "id" in b) ? { kind: "message" } : { kind: "none" },
});

const items = [
  card("errands", "cb-plan", 9, plan),
  card("errands", "cb-changed", 8, changed),
  card("errands", "cb-trip", 4, trip),
  card("research", "cb-entry", 6, entry),
  card("research", "cb-jobs", 3, jobs),
  card("school", "cb-pset", 5, pset),
  card("school", "cb-study", 2, study),
];

const app = createChitti({
  home: resolve(process.env.CHITTI_HOME, `card-blocks-proof-${now}`),
  toolsBaseUrl: `http://127.0.0.1:${port}`,
  harnesses: { codex: new FakeHarness("codex", 10), claude: new FakeHarness("claude", 10) },
});
seedLab(app.log);
const user = (botId: string, minutes: number, text: string) =>
  ({
    at: now - minutes * 60_000,
    body: { type: "item.added", item: { kind: "user", id: `cb-u-${botId}`, botId, at: now - minutes * 60_000, text } },
  }) as { at: number; body: EventBody };
app.log.importHistory([
  user("errands", 10, "Plan Lisbon after Christmas. Keep the flight under $500."),
  user("research", 7, "Check Portugal entry rules and which internships close this week."),
  ...items.map((item) => ({ at: item.at, body: { type: "item.added", item } as EventBody })),
  {
    at: now - 60_000,
    body: {
      type: "card.closed",
      botId: "school",
      itemId: "cb-study",
      close: {
        status: "answered",
        why: "answer",
        by: "you",
        via: "web",
        answer: { type: "values", values: studyValues },
        commandId: "cb-study-answer",
      },
    },
  },
]);

const server = startHttp({
  port,
  host: "127.0.0.1",
  webDist: resolve("apps/web/dist"),
  version: "card-blocks-proof",
  chitti: app,
  whoIs: trustLocal,
});
const web = `http://127.0.0.1:${port}`;

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(`FAILED: ${label}`);
  console.log(`ok: ${label}`);
}

const cardOf = (page: Page, title: string) =>
  page.locator(".msg.card.dyn").filter({ has: page.locator("p.t", { hasText: title }) });

async function shoot(page: Page, tag: string) {
  for (const [bot, titles] of [
    ["errands", ["Your Lisbon plan", "TAP changed your flight", "Lisbon after Christmas"]],
    ["research", ["Portugal entry for a US passport", "Internships closing this week"]],
    ["school", ["Problem Set 5 progress", "Study block for the econ final"]],
  ] as const) {
    await page.goto(`${web}/b/${bot}`);
    for (const title of titles) {
      const el = cardOf(page, title);
      await el.waitFor();
      await el.scrollIntoViewIfNeeded();
      await el.screenshot({ path: `${evidence}/${tag}-${title.replace(/\W+/g, "-").toLowerCase()}.png` });
    }
    await page.screenshot({ path: `${evidence}/${tag}-${bot}-viewport.png` });
  }
}

async function answerTrip(page: Page, tag: string) {
  await page.goto(`${web}/b/errands`);
  const tripCard = cardOf(page, "Lisbon after Christmas");
  await tripCard.scrollIntoViewIfNeeded();
  await tripCard.getByRole("button", { name: "Send picks" }).click();
  check(
    await tripCard.getByRole("alert").filter({ hasText: '"Flight out" needs an answer.' }).isVisible(),
    `${tag}: sending empty names the first missing answer`,
  );
  await tripCard.getByRole("radio", { name: /TAP 218/ }).click();
  check(await tripCard.getByRole("radio", { name: /TAP 218/ }).isChecked(), `${tag}: ranked pick is a checked radio`);
  const start = iso(6);
  const end = iso(9);
  const day = (d: string) => tripCard.getByRole("button", { name: new RegExp(`^${longDate(d)}`) });
  for (const d of [start, end]) {
    while (!(await day(d).count())) await tripCard.getByRole("button", { name: "Next month" }).click();
    await day(d).click();
  }
  check(
    await tripCard.getByText("3 nights").isVisible(),
    `${tag}: range summary counts 3 nights between check-in and check-out`,
  );
  await tripCard.screenshot({ path: `${evidence}/${tag}-trip-filled.png` });
  await tripCard.getByRole("radio", { name: "7:30 PM", exact: true }).click();
  await tripCard.getByRole("button", { name: "Send picks" }).click();
  await tripCard.locator(".dyn-answers").waitFor();
  await tripCard.screenshot({ path: `${evidence}/${tag}-trip-answered.png` });
  const state = await (await fetch(`${web}/api/state`)).json();
  const item = state.bots.errands.items.find((i: { id: string }) => i.id === "cb-trip");
  const values = { flight: "TAP 218 · 9:05 AM", stay: [start, end], dinner: "19:30" };
  check(JSON.stringify(item.answer?.values) === JSON.stringify(values), `${tag}: server stored the typed answer`);
  console.log(`   model sees: ${answerForModel(trip, { type: "values", values }).replaceAll("\n", " | ")}`);
  const lines = answerLines(trip, values);
  check(
    await tripCard.locator(".dyn-answers").getByText(lines[1]!.text).isVisible(),
    `${tag}: answered card reads the range back in words`,
  );
}

async function keyboard(page: Page, tag: string) {
  await page.goto(`${web}/b/research`);
  const jobsCard = cardOf(page, "Internships closing this week");
  await jobsCard.scrollIntoViewIfNeeded();
  await jobsCard.getByRole("radio", { name: /Linear/ }).focus();
  await page.keyboard.press("ArrowUp");
  check(await jobsCard.getByRole("radio", { name: /Figma/ }).isChecked(), `${tag}: arrow keys move the ranked pick`);
  await jobsCard.getByRole("radiogroup", { name: "Hour" }).getByRole("radio", { name: "2 PM", exact: true }).click();
  check(
    await jobsCard.getByRole("radiogroup", { name: "Minute" }).getByRole("radio", { name: "2:00 PM" }).isChecked(),
    `${tag}: picking an hour picks its first minute`,
  );
  await jobsCard.getByRole("radiogroup", { name: "Minute" }).getByRole("radio", { name: "2:30 PM" }).click();
  await jobsCard.screenshot({ path: `${evidence}/${tag}-jobs-filled.png` });
  await page.goto(`${web}/b/errands`);
  const tripCard = cardOf(page, "Lisbon after Christmas");
  if (await tripCard.locator(".dyn-answers").count()) return;
  const focusDay = tripCard.locator(".cb-dayc[tabindex='0']");
  await focusDay.focus();
  const before = await focusDay.getAttribute("data-iso");
  await page.keyboard.press("ArrowDown");
  await page
    .waitForFunction((was) => (document.activeElement as HTMLElement | null)?.dataset.iso !== was, before, {
      timeout: 2000,
    })
    .catch(() => {});
  const after = await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.iso);
  check(after && before && after > before, `${tag}: ArrowDown moves calendar focus a week (${before} -> ${after})`);
}

async function drive(browser: Browser, engine: string, width: number, dark: boolean, answer: boolean) {
  const tag = `${engine}-${width}-${dark ? "dark" : "light"}`;
  const context = await browser.newContext({
    viewport: { width, height: width < 600 ? 844 : 900 },
    colorScheme: dark ? "dark" : "light",
  });
  if (dark) await context.addInitScript(() => localStorage.setItem("chitti-theme", "dark"));
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`page error (${tag}):`, e.message));
  page.on("console", (m) => m.type() === "error" && console.log(`console (${tag}):`, m.text()));
  await shoot(page, tag);
  await keyboard(page, tag);
  if (answer) await answerTrip(page, tag);
  await context.close();
}

try {
  const runs: [string, () => Promise<Browser>, [number, boolean, boolean][]][] = [
    [
      "chromium",
      () => chromium.launch({ channel: "chrome", headless: true }),
      [
        [1440, false, false],
        [1440, true, false],
        [390, true, false],
        [390, false, true],
      ],
    ],
    ["firefox", () => firefox.launch({ headless: true }), [[390, true, false]]],
  ];
  for (const [engine, launch, shots] of runs) {
    const browser = await launch();
    for (const [width, dark, answer] of shots) await drive(browser, engine, width, dark, answer);
    await browser.close();
  }
  console.log(`evidence in ${evidence}`);
} finally {
  server.stop(true);
  await app.close();
}
