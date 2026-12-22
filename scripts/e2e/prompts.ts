import assert from "node:assert/strict";
import type { DynamicCard } from "@chitti/core/protocol";
import { checkChat } from "./chat-fixture.ts";
import { oneQuestion, weekend } from "./promptForms.ts";

await checkChat("prompts", async ({ page, chitti, base, shot, touch }) => {
  const botId = "travel";
  assert(chitti.dispatch("travel", { type: "bot.create", id: botId, job: "Make travel plans", apps: [] }).ok);
  const post = (id: string, card: DynamicCard = weekend) =>
    chitti.log.append({
      type: "item.added",
      item: { kind: "card", id, botId, at: Date.now(), answer: null, waiter: { kind: "message" }, card },
    });
  post("first");
  await page.goto(`${base}/b/${botId}`);
  const card = page.locator("#request-first");
  const button = (name: string) => card.getByRole("button", { name, exact: true });
  await card.getByText("1 of 4", { exact: true }).waitFor();
  await button("Next").click();
  await card.getByRole("alert").filter({ hasText: "needs an answer" }).waitFor();
  await card.locator("label.cop").filter({ hasText: "Morning" }).click();
  await button("Next").click();
  await card.locator("label.cop").filter({ hasText: "Direct train" }).click();
  await card.locator("label.cop").filter({ hasText: "Quiet car" }).click();
  await shot("multiple");
  await button("Next").click();
  const fare = card.getByLabel("Maximum fare");
  await fare.fill("5");
  await button("Next").click();
  await card.getByRole("alert").filter({ hasText: "under 20" }).waitFor();
  await fare.fill("85");
  await button("Back").click();
  assert.equal(await card.getByRole("checkbox", { checked: true }).count(), 2);
  await button("Next").click();
  assert.equal(await fare.inputValue(), "85");
  const switchBot = async (id: string) => {
    if (touch) await page.getByRole("button", { name: /^Back to chats/ }).click();
    await page.getByText(id, { exact: true }).first().click();
    await page.waitForURL(`${base}/b/${id}`);
  };
  await switchBot("school");
  await page.locator("#request-first").waitFor({ state: "detached" });
  await switchBot("travel");
  await fare.waitFor();
  assert.equal(await fare.inputValue(), "85");
  await button("Next").click();
  await button("Review").click();
  await card.getByText("Check your answers").waitFor();
  const review = card.locator(".ckv");
  assert.match((await review.textContent()) ?? "", /Quiet car, Direct train/);
  assert.match((await review.textContent()) ?? "", /Skipped/);
  assert.equal(chitti.log.state().cards.first?.status, "open");
  await button("Change Maximum fare").click();
  await fare.fill("95");
  await button("Next").click();
  await button("Review").click();
  await review.getByText("95 USD").waitFor();
  await shot("review");
  await button("Send preferences").click();
  await card.getByText("You answered 3 questions").click();
  await card.getByText("95 USD").waitFor();
  assert.deepEqual(chitti.log.state().cards.first?.close?.answer, {
    type: "values",
    values: { when: "Morning", priority: ["Quiet car", "Direct train"], limit: 95 },
  });
  post("second");
  const second = page.locator("#request-second");
  await second.getByRole("button", { name: "Not now" }).click();
  await second.getByText("You skipped it").waitFor();
  assert.equal(chitti.log.state().cards.second?.close?.answer?.type, "dismissed");
  post("one", oneQuestion);
  const one = page.locator("#request-one");
  await one.getByText("Window or aisle?", { exact: true }).waitFor();
  await one.locator("label.cop").filter({ hasText: "Aisle" }).click();
  await shot("one-question");
  await one.getByRole("button", { name: "Save seat", exact: true }).click();
  await one.getByRole("button").filter({ hasText: "Aisle" }).waitFor();
  assert.deepEqual(chitti.log.state().cards.one?.close?.answer, { type: "values", values: { seat: "Aisle" } });
  await page.reload();
  await card.getByText("You answered 3 questions").click();
  await card.getByText("95 USD").waitFor();
  assert.equal(await button("Send preferences").count(), 0);
});
