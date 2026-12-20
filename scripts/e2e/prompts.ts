import assert from "node:assert/strict";
import { DynamicCard } from "@chitti/core/protocol";
import { checkChat } from "./chat-fixture.ts";

await checkChat("prompts", async ({ page, chitti, base, shot, touch }) => {
  const botId = "travel";
  assert(chitti.dispatch("travel", { type: "bot.create", id: botId, about: "Make travel plans", apps: [] }).ok);
  const guided = DynamicCard.parse({
    type: "dynamic",
    title: "Weekend by rail",
    presentation: "steps",
    submit: "Send preferences",
    blocks: [
      { type: "text", text: "I’ll use these for a short list. No bookings." },
      {
        type: "choice",
        label: "When should we leave?",
        id: "when",
        options: [{ label: "Morning", note: "Arrive before lunch" }, { label: "Afternoon" }],
      },
      {
        type: "choice",
        label: "What matters most?",
        multiple: true,
        id: "priority",
        options: [{ label: "Quiet car" }, { label: "Direct train" }, { label: "Flexible ticket" }],
      },
      { type: "number_input", id: "limit", label: "Maximum fare", min: 20, max: 300, unit: "USD" },
      { type: "text_input", id: "other", label: "Anything else?", required: false },
    ],
  });
  const post = (id: string) =>
    chitti.log.append({
      type: "item.added",
      item: { kind: "card", id, botId, at: Date.now(), answer: null, waiter: { kind: "message" }, card: guided },
    });
  post("first");
  await page.goto(`${base}/b/${botId}`);
  const card = page.locator("#request-first .dyn");
  const button = (name: string) => card.getByRole("button", { name, exact: true });
  const status = card.getByRole("status");
  await status.filter({ hasText: "Question 1 of 4" }).waitFor();
  await button("Next").click();
  await card.getByRole("alert").filter({ hasText: "needs an answer" }).waitFor();
  await card.locator("label.opt").filter({ hasText: "Morning" }).click();
  await button("Next").click();
  await card.getByRole("checkbox", { name: /Direct train/ }).click();
  await card.getByRole("checkbox", { name: /Quiet car/ }).click();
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
    if (touch) await page.locator('.fab[aria-label="Back"]').click();
    await page.getByText(id, { exact: true }).first().click();
    await page.waitForURL(`${base}/b/${id}`);
  };
  await switchBot("school");
  await page.locator("#request-first").waitFor({ state: "detached" });
  await switchBot("travel");
  await fare.waitFor();
  assert.equal(await fare.inputValue(), "85");
  await button("Next").click();
  await button("Review answers").click();
  await status.filter({ hasText: "Review your answers" }).waitFor();
  const review = card.locator(".dyn-review");
  assert.match((await review.textContent()) ?? "", /Quiet car, Direct train/);
  assert.match((await review.textContent()) ?? "", /Skipped/);
  assert.equal(chitti.log.state().cards.first?.status, "open");
  await button("Edit Maximum fare").click();
  await fare.fill("95");
  await button("Next").click();
  await button("Review answers").click();
  await review.getByText("95 USD").waitFor();
  await shot("review");
  await button("Send preferences").click();
  await review.waitFor({ state: "detached" });
  await card.locator(".dyn-answers").getByText("95 USD").waitFor();
  assert.deepEqual(chitti.log.state().cards.first?.close?.answer, {
    type: "values",
    values: { when: "Morning", priority: ["Quiet car", "Direct train"], limit: 95 },
  });
  post("second");
  const second = page.locator("#request-second .dyn");
  await second.getByRole("button", { name: "Not now" }).click();
  await second.waitFor({ state: "detached" });
  assert.equal(chitti.log.state().cards.second?.close?.answer?.type, "dismissed");
  await page.reload();
  await card.getByText("95 USD").waitFor();
  assert.equal(await button("Send preferences").count(), 0);
});
