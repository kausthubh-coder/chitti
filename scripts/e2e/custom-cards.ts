import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { forEveryApp } from "@chitti/core/dynamicCard.logic";
import { DynamicCard } from "@chitti/core/protocol";
import { fitsInCard, readable } from "./cardChecks.ts";
import { checkChat } from "./chat-fixture.ts";

const guide = readFileSync(resolve("apps/server/src/bots/skills/cards/show_card.md"), "utf8");
const designed = [...guide.matchAll(/```json\r?\n([\s\S]*?)```/g)]
  .map(([, json]) => JSON.parse(json!) as { title: string; blocks: { type: string }[] })
  .filter((card) => card.blocks.some((block) => block.type === "custom"));

const words = (text: string, size = "body", tone = "plain") => ({ type: "text", text, size, tone });
const tooWide = {
  title: "Too much",
  blocks: [{ type: "custom", rows: [{ columns: [{ parts: [words("Your package is almost there", "big")] }] }] }],
};
const ready: Record<string, unknown[]> = {
  budget: [
    {
      type: "custom",
      rows: [
        { columns: [{ parts: [words("$180 left", "big"), words("5 days to go", "small", "quiet")] }] },
        { columns: [{ parts: [{ type: "meter", label: "Spent", text: "$320 of $500", share: 0.64 }] }] },
        {
          columns: [
            { parts: [{ type: "trend", label: "Daily spending, last week", values: [12, 30, 8, 22, 41, 18, 9] }] },
          ],
        },
        {
          style: "panel",
          columns: [
            { parts: [{ type: "picture", url: "page:missing.png", alt: "Dana Whitfield", shape: "round" }] },
            { parts: [words("Dana Whitfield", "title"), words("Owes you $24", "small", "quiet")] },
            { align: "end", parts: [{ type: "badge", text: "Overdue", tone: "bad" }] },
          ],
        },
        {
          columns: [
            { parts: [{ type: "picture", url: "page:missing.png", alt: "🎵 Midnights" }] },
            { parts: [words("Vinyl", "title"), words("$34", "small", "quiet")] },
          ],
        },
      ],
    },
  ],
  numbers: [
    {
      type: "stats",
      items: [
        { label: "Sent", value: "24" },
        { label: "Waiting for your OK", value: "6" },
        { label: "Due now", value: "12" },
        { label: "Replies", value: "3", note: "2 are interviews" },
      ],
    },
    {
      type: "bars",
      items: [
        { label: "Robotics", value: 12 },
        { label: "Web", value: 6 },
        { label: "Embedded", value: 3 },
      ],
    },
    { type: "links", links: [{ label: "Open the list", url: "https://example.com" }] },
  ],
  trip: [
    {
      type: "timeline",
      items: [
        { day: "Fri, Jan 8", when: "9:05 AM", title: "Circuits lecture", state: "done" },
        { when: "1:00 PM", title: "Advising with Dr. Cole", note: "Bring the degree audit", state: "now" },
        { when: "3:30 PM", title: "Study group", state: "cancelled" },
      ],
    },
    {
      type: "checklist",
      items: [
        { label: "Book the flight", state: "done" },
        { label: "Reserve the car", state: "blocked", note: "Needs your license number" },
      ],
    },
    { type: "changes", items: [{ label: "Seat", before: "14C", after: "3A" }] },
  ],
};

await checkChat("custom-cards", async ({ page, chitti, base, shot }) => {
  const botId = "research";
  const say = (card: unknown) =>
    assert(
      chitti.dispatch(crypto.randomUUID(), { type: "chat.send", botId, text: `card: ${JSON.stringify(card)}` }).ok,
    );
  await page.goto(`${base}/b/${botId}`);
  assert.equal(designed.length, 2, "The guide shows two designed cards");
  for (const card of designed) {
    say(card);
    const shown = page.locator("section.acard", { hasText: card.title });
    await shown.locator(".custom").waitFor();
    await fitsInCard(shown, card.title);
    await readable(shown, card.title);
    await shown.scrollIntoViewIfNeeded();
    await shot(card.title.replaceAll(" ", "-").toLowerCase());
  }
  const rows = page.locator("section.acard", { hasText: "Two jobs opened today" }).getByRole("link");
  assert.deepEqual(await rows.evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href)), [
    "https://jobs.example.com/1",
    "https://jobs.example.com/2",
  ]);

  say(tooWide);
  await page.getByText("is too long to be big").waitFor();
  assert.equal(await page.locator("section.acard", { hasText: "Too much" }).count(), 0, "A bad layout never shows");

  for (const [id, blocks] of Object.entries(ready))
    chitti.log.append({
      type: "item.added",
      item: {
        kind: "card",
        answer: null,
        id,
        botId,
        at: Date.now(),
        waiter: { kind: "none" },
        card: forEveryApp(DynamicCard.parse({ type: "dynamic", title: `Your ${id}`, blocks })),
      },
    });
  for (const id of Object.keys(ready)) {
    const card = page.locator(`#request-${id}`);
    await card.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await fitsInCard(card, id);
    await readable(card, id);
    await shot(id);
  }
  const lost = (name: string) => page.locator("#request-budget").getByRole("img", { name }).textContent();
  assert.deepEqual([await lost("Dana Whitfield"), await lost("🎵 Midnights")], ["D", "🎵"], "Missing pictures");
  const bars = await page
    .locator("#request-numbers .cbars .cmeter > i > i")
    .evaluateAll((all) =>
      all.map((bar) => bar.getBoundingClientRect().width / bar.parentElement!.getBoundingClientRect().width),
    );
  assert.deepEqual(
    bars.map((share) => Math.round(share * 100)),
    [100, 50, 25],
    "Each bar is as long as its number",
  );
  const values = await page
    .locator("#request-numbers .cstats b")
    .evaluateAll((all) => all.map((value) => Math.round(value.getBoundingClientRect().top)));
  assert.equal(values[2], values[3], "Numbers in a row line up when only one has a note");
});
