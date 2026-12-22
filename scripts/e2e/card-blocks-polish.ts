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

async function fitsInCard(card: Locator, label: string) {
  const outside = await card.evaluate((root) => {
    const box = root.getBoundingClientRect();
    return [...root.querySelectorAll<HTMLElement>("*")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && (r.left < box.left - 1 || r.right > box.right + 1);
      })
      .map((el) => `${el.className || el.tagName} ${Math.round(el.getBoundingClientRect().right - box.right)}px`);
  });
  assert.deepEqual(outside, [], `${label}: nothing spills out of the card`);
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
      if (!node.textContent?.trim() || el.closest(".cop i, :disabled, option, [aria-hidden='true']")) continue;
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

await checkChat("card-blocks-polish", async ({ chitti, page, base, shot }) => {
  const botId = "travel";
  assert(chitti.dispatch(botId, { type: "bot.create", id: botId, job: "Plan trips", apps: [] }).ok);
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
  post("trip", trip, 1000);
  await page.goto(`${base}/b/${botId}`);
  const reportCard = page.locator("#request-report");
  await reportCard.waitFor();
  for (const part of ["clist", "cfindings", "cchanges"]) {
    await reportCard.locator(`.${part}`).first().scrollIntoViewIfNeeded();
    await shot(part);
  }
  await fitsInCard(reportCard, "report");
  await readable(reportCard, "report");

  const card = page.locator("#request-trip");
  const step = async (text: string) => {
    await card.locator(".cstep").filter({ hasText: text }).waitFor();
    await fitsInCard(card, text);
    await readable(card, text);
    await shot(text.replaceAll(" ", "-").toLowerCase());
  };
  await card.scrollIntoViewIfNeeded();
  await step("1 of 3");
  await card.getByRole("radio").first().focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await tabTo(page, card, "Next");
  await page.keyboard.press("Enter");

  await step("2 of 3");
  await card.getByLabel("Check in").fill(iso(2));
  await card.getByLabel("Check out").fill(iso(12));
  await card.getByRole("button", { name: "Next", exact: true }).click();
  await card.getByRole("alert").waitFor();
  await card.getByLabel("Check out").fill(iso(5));
  await card.getByRole("button", { name: "Next", exact: true }).click();

  await step("3 of 3");
  await card.getByLabel(/When should I book dinner/).selectOption("19:30");
  await tabTo(page, card, "Review");
  await page.keyboard.press("Enter");

  await step("Check your answers");
  await tabTo(page, card, "Send picks");
  await page.keyboard.press("Enter");
  await card.getByText("You answered 3 questions").click();
  await card.getByText("7:30 PM").waitFor();
  assert.deepEqual(chitti.log.state().cards.trip?.close?.answer, {
    type: "values",
    values: { flight: options[2][0], stay: [iso(2), iso(5)], dinner: "19:30" },
  });
  await shot("answered");
});
