import assert from "node:assert/strict";
import { DynamicCard } from "@chitti/core/protocol";
import type { Locator, Page } from "playwright-core";
import { checkChat } from "./chat-fixture.ts";

const iso = (days: number) => {
  const date = new Date(Date.now() + days * 86_400_000);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

const long = (text: string, size: number) =>
  text
    .repeat(Math.ceil(size / text.length))
    .slice(0, size)
    .trim();

const report = DynamicCard.parse({
  type: "dynamic",
  title: "Everything I checked for the Lisbon trip, with the parts I'm still unsure about",
  blocks: [
    {
      type: "timeline",
      items: [
        {
          day: "Saturday, December 26 (travel day)",
          when: "Tomorrow 9:05 AM",
          title: long("TAP 218 from Newark Terminal B to Lisbon Humberto Delgado, aisle seat near the front ", 120),
          note: long("Bag drop opens three hours early; the lounge pass covers one guest and breakfast. ", 200),
          state: "done",
        },
        {
          day: "Saturday, December 26 (travel day)",
          when: "4:30 PM",
          title: "Check in at Memmo Alfama and ask for the quiet room facing the river",
          state: "now",
        },
        { when: "7:30 PM", title: "Dinner at Taberna da Rua das Flores", note: "Table for one, no deposit" },
        {
          day: "Sunday, December 27",
          when: "1:00 PM",
          title: "Belém lunch",
          note: "Moved to Monday because the monastery is closed",
          state: "cancelled",
        },
      ],
    },
    {
      type: "checklist",
      items: [
        { label: "Download the boarding pass", state: "done" },
        {
          label: long("Ask the hotel whether the late check-in fee also applies to arrivals after 11 PM ", 120),
          state: "doing",
          note: long("Waiting on their reply to the email I sent at 3 PM. ", 200),
        },
        {
          label: "Book the airport transfer",
          state: "blocked",
          note: "https://www.example-transfers.pt/booking/confirmation/ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
        },
        { label: "Travel insurance", state: "skipped" },
        { label: "Send you the final plan before paying anything", state: "todo" },
      ],
    },
    {
      type: "findings",
      items: [
        {
          claim: "No visa for stays under 90 days",
          detail: long("Counted within any 180-day window across the whole Schengen area, not just Portugal. ", 400),
          confidence: "high",
          sources: [
            { label: "State Department travel advisory", url: "https://travel.state.gov/content/travel.html" },
            {
              label: long("European Union official travel information portal ", 60),
              url: "https://a-really-long-subdomain-name.travel-europe.europa.eu/etias_en",
            },
            { label: "Your notes", url: "page:notes/travel.md" },
          ],
        },
        {
          claim: long(
            "The passport should stay valid for three months after the day you leave the Schengen area ",
            200,
          ),
          confidence: "low",
          sources: [{ label: "Embassy page", url: "https://www.portugal.gov.pt/en" }],
        },
      ],
    },
    {
      type: "changes",
      items: [
        { label: "Departure", before: "9:05 AM", after: "11:40 AM", note: "Same day" },
        {
          label: long("Confirmation code for the replacement booking ", 60),
          before: "XJ4K2L",
          after: "TAPREBOOK-2026-12-26-NEWARK-LISBON-0000000000000000",
        },
        {
          label: "Hotel note",
          before: long("Arriving around 9 PM, please keep the room and leave the key at the front desk. ", 200),
          after: long("Arriving close to midnight now; the night porter has the key and the room is paid. ", 200),
        },
        { label: "Meal", after: "Vegetarian" },
        { label: "Lounge pass", before: "Included" },
      ],
    },
  ],
});

const options = [
  ["TAP 218 · 11:40 AM · nonstop from Newark, lands before midnight in Lisbon", "$412"],
  ["United 64 · 6:40 PM overnight, arriving the next morning tired", "$468"],
  ["Iberia 6252 · 1:15 PM with one stop in Madrid and a tight connection", "$389"],
  [long("Azores Airlines 222 · 7:00 PM via Ponta Delgada with a long layover ", 120), "$355"],
  ["Stay home and keep the refund credit for spring", "$0"],
] as const;

const trip = DynamicCard.parse({
  type: "dynamic",
  title: "Pick the new flight, the hotel nights and dinner",
  presentation: "steps",
  submit: "Send picks",
  blocks: [
    { type: "text", text: "TAP moved your flight. Here are the options that still fit the $500 cap." },
    {
      type: "ranked_choice",
      id: "flight",
      label: "Which flight should I hold for you while you decide on the hotel?",
      help: "Nothing is booked until you approve the payment card.",
      options: options.map(([label, price], i) => ({
        label,
        why: long(
          "Cheapest nonstop that still lands on the same day so you keep the hotel booking ",
          i === 3 ? 160 : 70,
        ),
        facts: [price, i === 1 ? "Red-eye, no lie-flat seats left" : "Nonstop", "7h 10m"],
      })),
    },
    {
      type: "date_range",
      id: "stay",
      label: "Hotel nights",
      count: "nights",
      min: iso(1),
      max: iso(70),
      max_length: 7,
      help: "Up to a week; the hotel holds the rate until Friday.",
    },
    { type: "time_input", id: "dinner", label: "When should I book dinner on the first night?", required: false },
  ],
});

const shortTimes = DynamicCard.parse({
  type: "dynamic",
  title: "Dinner time",
  blocks: [{ type: "time_input", id: "slot", label: "Table at", min: "18:00", max: "21:00", step: 30 }],
});

const cardOf = (page: Page, title: string) =>
  page.locator(".msg.card.dyn").filter({ has: page.locator("p.t", { hasText: title }) });

async function fitsInCard(card: Locator, label: string) {
  const outside = await card.evaluate((root) => {
    const box = root.getBoundingClientRect();
    return [...root.querySelectorAll<HTMLElement>("*")]
      .filter((el) => {
        if (el.closest(".cb-timepick .cb-chips:first-child, .dyn-native, .cb-sr")) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.left < box.left - 1 || r.right > box.right + 1);
      })
      .map((el) => `${el.className || el.tagName} ${Math.round(el.getBoundingClientRect().right - box.right)}px`);
  });
  assert.deepEqual(outside, [], `${label}: nothing spills out of the card`);
}

async function tagsStartLines(card: Locator, label: string) {
  const indented = await card.evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>(".cb-tag, .cb-sure")]
      .filter((tag) => {
        const parent = tag.parentElement!.getBoundingClientRect();
        const r = tag.getBoundingClientRect();
        const wrapped = r.top >= parent.top + 4;
        const atStart = r.left - parent.left < 12;
        return wrapped && atStart && r.left - parent.left > 1;
      })
      .map((tag) => tag.textContent),
  );
  assert.deepEqual(indented, [], `${label}: a wrapped tag starts flush with its text`);
}

async function readable(card: Locator, label: string) {
  const low = await card.evaluate((root) => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (color: string) => {
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = "#000";
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255] as const;
    };
    const over = (top: readonly number[], under: readonly number[]) =>
      [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!));
    const backdrop = (el: Element) => {
      const layers: (readonly number[])[] = [];
      for (let node: Element | null = el; node; node = node.parentElement) {
        const bg = rgba(getComputedStyle(node).backgroundColor);
        if (bg[3] > 0) layers.push(bg);
        if (bg[3] >= 0.99) break;
      }
      let base: number[] = [...rgba(getComputedStyle(document.body).backgroundColor)].slice(0, 3);
      for (const layer of layers.reverse()) base = over(layer, base);
      return base;
    };
    const lum = (c: readonly number[]) => {
      const [r, g, b] = c.map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const failures: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement!;
      if (!node.textContent?.trim() || el.closest(".cb-sr, :disabled, [aria-hidden='true']")) continue;
      if (!el.closest("[class*='cb-'], .dyn-help, .dyn-label")) continue;
      const bg = backdrop(el);
      const fg = over(rgba(getComputedStyle(el).color), bg);
      const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
      const ratio = (hi! + 0.05) / (lo! + 0.05);
      if (ratio < 4.5)
        failures.push(`${el.className || el.tagName} "${node.textContent.trim().slice(0, 24)}" ${ratio.toFixed(2)}`);
    }
    return [...new Set(failures)];
  });
  assert.deepEqual(low, [], `${label}: card text has 4.5:1 contrast`);
}

const active = (page: Page) =>
  page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return {
      name: el?.getAttribute("aria-label") ?? el?.closest("label")?.textContent?.trim() ?? el?.textContent?.trim(),
      iso: el?.dataset.iso ?? null,
      outlined: (() => {
        if (!el) return false;
        const target = el.matches(".dyn-native")
          ? el.closest("label")!
          : el.matches(".cb-dayc")
            ? el.firstElementChild!
            : el;
        const style = getComputedStyle(target);
        return style.outlineStyle !== "none" || style.boxShadow !== "none";
      })(),
    };
  });

const nextFrame = (page: Page) =>
  page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

async function key(page: Page, name: string) {
  await page.keyboard.press(name);
  await nextFrame(page);
}

async function tabTo(page: Page, card: Locator, name: string) {
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press("Tab");
    const focused = await card.evaluate((root, wanted) => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && root.contains(el) && el.textContent?.trim() === wanted;
    }, name);
    if (focused) return;
  }
  throw new Error(`Tab never reached "${name}"`);
}

await checkChat("card-blocks-polish", async ({ chitti, page, base, shot, touch }) => {
  const botId = "travel";
  assert(chitti.dispatch(botId, { type: "bot.create", id: botId, about: "Plan trips", apps: [] }).ok);
  const post = (id: string, card: DynamicCard, ago: number) =>
    chitti.log.append({
      type: "item.added",
      item: {
        kind: "card",
        id,
        botId,
        at: Date.now() - ago,
        answer: null,
        waiter: card.blocks.some((b) => "id" in b) ? { kind: "message" } : { kind: "none" },
        card,
      },
    });
  post("report", report, 3000);
  post("dinner", shortTimes, 2000);
  post("trip", trip, 1000);
  await page.goto(`${base}/b/${botId}`);
  const theme = await page.evaluate(() => localStorage.getItem("chitti-theme"));
  const prefix = `${process.argv[2] === "firefox" ? "firefox" : "chrome"}-${theme}-${page.viewportSize()?.width}`;
  const snap = (el: Locator, name: string) =>
    el.screenshot({
      path: `.agents/reports/grok-runtime/card-blocks-polish/${prefix}-${name}.png`,
      animations: "disabled",
    });

  const reportCard = cardOf(page, "Everything I checked");
  await reportCard.waitFor();
  for (const part of ["cb-timeline", "cb-checklist", "cb-findings", "cb-changes"]) {
    await reportCard.locator(`.${part}`).scrollIntoViewIfNeeded();
    await snap(reportCard.locator(`.${part}`), `${part}`);
  }
  await fitsInCard(reportCard, "report");
  await tagsStartLines(reportCard, "report");
  await readable(reportCard, "report");

  const dinner = cardOf(page, "Dinner time");
  await dinner.scrollIntoViewIfNeeded();
  const chips = await dinner
    .locator(".cb-chip")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
  assert.equal(new Set(chips.map(Math.round)).size, 1, "short time list chips share one width");
  await snap(dinner, `dinner`);
  await readable(dinner, "dinner");

  const card = cardOf(page, "Pick the new flight");
  await card.scrollIntoViewIfNeeded();
  await card.getByRole("status").filter({ hasText: "Question 1 of 3" }).waitFor();
  await fitsInCard(card, "ranked step");
  await tagsStartLines(card, "ranked step");
  await readable(card, "ranked step");
  await snap(card, `ranked-step`);

  await card.getByRole("radio").first().focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal(await card.getByRole("radio", { checked: true }).getAttribute("name"), `trip-flight`);
  assert((await active(page)).outlined, "focused ranked option shows a focus ring");
  await tabTo(page, card, "Next");
  await page.keyboard.press("Enter");

  await card.getByRole("status").filter({ hasText: "Question 2 of 3" }).waitFor();
  await nextFrame(page);
  const first = await active(page);
  assert.equal(first.iso, iso(1), "the date step focuses the first pickable day, not the month arrows");
  assert(first.outlined, "focused day shows a focus ring");
  await key(page, "ArrowLeft");
  await key(page, "ArrowUp");
  assert.equal((await active(page)).iso, iso(1), "arrows never move focus onto a day before the earliest date");
  await key(page, "Tab");
  await key(page, "Shift+Tab");
  assert.equal((await active(page)).iso, iso(1), "the grid keeps one reachable day after blocked arrows");
  await key(page, "ArrowRight");
  await key(page, "Enter");
  for (let i = 0; i < 9; i++) await key(page, "ArrowRight");
  await key(page, "Enter");
  await card.locator(".cb-rangehint").filter({ hasText: "9 nights" }).waitFor();
  await card.getByText("up to 7 nights").waitFor();
  await snap(card, `range-too-long`);
  for (let i = 0; i < 9; i++) await key(page, "ArrowLeft");
  await key(page, "Enter");
  for (let i = 0; i < 3; i++) await key(page, "ArrowRight");
  await key(page, "Enter");
  await card.locator(".cb-rangehint").filter({ hasText: "3 nights" }).waitFor();
  await fitsInCard(card, "date step");
  await readable(card, "date step");
  await snap(card, `date-step`);
  await tabTo(page, card, "Next");
  await key(page, "Enter");

  await card.getByRole("status").filter({ hasText: "Question 3 of 3" }).waitFor();
  const hours = card.getByRole("radiogroup", { name: "Hour" });
  await hours.getByRole("radio").first().focus();
  await page.keyboard.press("Space");
  for (let i = 0; i < 19; i++) await key(page, "ArrowRight");
  assert(await hours.getByRole("radio", { name: "7 PM", exact: true }).isChecked(), "arrows reach 7 PM");
  const seen = await hours.evaluate((row) => {
    const on = row.querySelector(".cb-chip.on")!.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    return on.left >= box.left - 1 && on.right <= box.right + 1;
  });
  assert(seen, "the picked hour scrolls into view");
  await page.keyboard.press("Tab");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  assert(await card.getByRole("radio", { name: "7:30 PM", exact: true }).isChecked(), "minutes follow the hour");
  await fitsInCard(card, "time step");
  await readable(card, "time step");
  await snap(card, `time-step`);
  await tabTo(page, card, "Review answers");
  await page.keyboard.press("Enter");

  await card.getByRole("status").filter({ hasText: "Review your answers" }).waitFor();
  await fitsInCard(card, "review");
  await shot("review");
  await snap(card, `review`);
  await tabTo(page, card, "Send picks");
  await page.keyboard.press("Enter");
  await card.locator(".dyn-answers").waitFor();
  const values = chitti.log.state().cards.trip?.close?.answer;
  assert.deepEqual(values, {
    type: "values",
    values: { flight: options[2][0], stay: [iso(2), iso(5)], dinner: "19:30" },
  });
  await snap(card, `answered`);
  if (touch) await shot("narrow");
});
