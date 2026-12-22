import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChatItem, EventBody } from "@chitti/core/protocol";
import { ITEMS_KEPT } from "@chitti/core/state.logic";
import { checkChat } from "./chat-fixture.ts";

const start = Date.UTC(2026, 9, 1, 17);
const HOUR = 3_600_000;

await checkChat(
  "search",
  async ({ page, chitti, home, base, shot, touch }) => {
    const { log } = chitti;
    for (const id of ["errands", "school"])
      assert(chitti.dispatch(id, { type: "bot.create", id, job: "", apps: [] }).ok);
    const at = (hour: number, body: EventBody) => ({ at: start + hour * HOUR, body });
    const said = (hour: number, id: string, text: string) =>
      at(hour, {
        type: "item.added",
        item: { kind: "bot", id, botId: "errands", at: start + hour * HOUR, text, harness: "claude" } as ChatItem,
      });
    log.importHistory([
      said(0, "old", "Dr. Alvarez can clean your teeth on October 9 at 3 PM"),
      ...Array.from({ length: 60 }, (_, i) => said(1 + i / 10, `early-${i}`, `Parcel ${i} arrived`)),
      at(8, {
        type: "item.added",
        item: {
          kind: "card",
          id: "pay",
          botId: "errands",
          at: start + 8 * HOUR,
          answer: null,
          card: {
            type: "approval",
            action: "pay",
            title: "Pay $12.20 to renew the library card?",
            rows: [["Card", "Public library"]],
            confirm: "Pay $12.20",
            decline: "Not now",
          },
        },
      }),
      at(8, { type: "card.answered", botId: "errands", itemId: "pay", answer: { type: "approve" } }),
      at(9, { type: "call.started", botId: "errands", callId: "ring", from: "you", reason: null }),
      at(9, { type: "call.answered", botId: "errands", callId: "ring" }),
      at(9, { type: "call.said", botId: "errands", callId: "ring", role: "you", text: "Is the umbrella ready?" }),
      at(9, { type: "call.said", botId: "errands", callId: "ring", role: "bot", text: "Pick it up on Oak Street." }),
      at(9, { type: "call.ended", botId: "errands", callId: "ring", status: "ended" }),
      ...Array.from({ length: ITEMS_KEPT + 50 }, (_, i) => said(10 + i / 10, `late-${i}`, `Ask them about theme ${i}`)),
    ]);
    const files = join(home, "bots", "school", "files");
    mkdirSync(files, { recursive: true });
    writeFileSync(join(files, "lab-report.md"), "# Lab report\n\nThe titration used 24 ml of vinegar.\n");
    log.append({ type: "turn.ended", botId: "school", turnId: "none", status: "completed" });
    await chitti.search.filesRead();

    const box = page.getByRole("textbox", { name: "Search bots and messages" });
    const hits = page.locator(".results .hit");
    const search = async (query: string, top: RegExp) => {
      await page.goto(base);
      await page.locator('[data-chat="errands"]').waitFor();
      await page.keyboard.press("Control+k");
      await box.fill(query);
      await hits.filter({ hasText: top }).first().waitFor();
      assert.match((await hits.first().textContent()) ?? "", top);
    };
    const landedOn = async (selector: string) => {
      const inView = () =>
        page.waitForFunction((target) => {
          const place = document.querySelector(target)?.getBoundingClientRect();
          return place && place.height > 0 && place.top >= 0 && place.bottom <= innerHeight;
        }, selector);
      await page.locator("#m-late-349").waitFor({ state: "attached" });
      await inView();
      await page.waitForTimeout(700);
      await inView();
    };

    await search("alvarez teeth", /Dr\. Alvarez can clean your teeth/);
    await shot("found-old");
    await hits.first().click();
    await landedOn("#m-old");
    await shot("landed-old");
    assert.equal(await page.getByText("Some messages in between aren't shown").count(), 1);

    await search("umbrela", /umbrella/);
    await hits.first().click();
    await landedOn("#call-ring");
    await shot("landed-call");
    assert.equal(await page.getByText("Some messages in between aren't shown").count(), 1);

    await search("approved library", /Approved · Pay \$12\.20/);
    await hits.first().click();
    await landedOn("#m-early-59");
    await landedOn("#call-ring");
    await shot("landed-card");

    await search("titration", /lab-report\.md: /);
    await hits.first().click();
    await page.getByRole("heading", { name: "Lab report" }).waitFor();
    await shot("opened-file");

    await page.goto(base);
    await page.locator('[data-chat="errands"]').waitFor();
    await page.keyboard.press("Control+k");
    await box.fill("the");
    await page.getByText("Nothing about “the”").waitFor();
    if (!touch) await shot("common-word");
  },
  { empty: true },
);
