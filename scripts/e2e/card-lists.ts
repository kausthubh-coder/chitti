import assert from "node:assert/strict";
import { forEveryApp } from "@chitti/core/dynamicCard.logic";
import type { CardBlock } from "@chitti/core/protocol";
import { checkChat } from "./chat-fixture.ts";

const people = Array.from({ length: 9 }, (_, i) => [
  `Bartholomew Featherstonehaugh ${i + 1}`,
  "Software Engineer, agent infrastructure",
  `bartholomew.${i + 1}@longcompanyname.example`,
  "LinkedIn, X",
]);

await checkChat("card-lists", async ({ page, chitti, base, shot }) => {
  const show = (id: string, title: string, blocks: CardBlock[]) =>
    chitti.log.append({
      type: "item.added",
      item: {
        kind: "card",
        answer: null,
        id,
        botId: "research",
        at: Date.now(),
        waiter: { kind: "message" },
        card: forEveryApp({ type: "dynamic", title, blocks, submit: "Send", dismiss: "Not now" }),
      },
    });
  const card = (id: string) => page.locator(`#request-${id}`);

  show("stats", "Today", [
    {
      type: "stats",
      items: [
        { label: "Sent today", value: "24" },
        { label: "Waiting for your OK", value: "6" },
        { label: "Due now", value: "12" },
        { label: "Replies this week", value: "3" },
      ],
    },
  ]);
  show("stands", "Laptop stands", [
    {
      type: "table",
      columns: ["Stand", "Price", 'Fits 14"'],
      rows: [
        ["Nulaxy C1", "$32", "Yes"],
        ["Rain mStand", "$45", "Yes"],
      ],
    },
  ]);
  show("people", "9 people", [{ type: "table", columns: ["Name", "Job", "Email", "Also on"], rows: people }]);
  await page.goto(`${base}/b/research`);

  await card("people").getByText("Show all 9").waitFor();
  assert.equal(await card("stands").locator("table").count(), 1, "A small table stays a table");
  assert.equal(await card("people").locator("table").count(), 0, "A wide one becomes a list");
  assert.equal(await card("people").locator("li").count(), 5);
  await shot("folded");
  await card("people").getByText("Show all 9").click();
  assert.equal(await card("people").locator("li").count(), 9);
  await card("people").getByText("Show less").click();
  assert.equal(await card("people").locator("li").count(), 5);

  const boxes = await card("stats")
    .locator(".cstats p")
    .evaluateAll((all) =>
      all.map((p) => ({
        left: p.getBoundingClientRect().left,
        value: p.querySelector("b")!.getBoundingClientRect().top,
      })),
    );
  assert.equal(new Set(boxes.map((b) => Math.round(b.left))).size, 2, "Four numbers sit two by two");
  assert.equal(Math.round(boxes[0]!.value), Math.round(boxes[1]!.value), "Numbers in a row line up");
  await card("stats").scrollIntoViewIfNeeded();
  await shot("stats");
});
