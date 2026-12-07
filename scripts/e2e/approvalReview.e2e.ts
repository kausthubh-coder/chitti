import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { boot, botId, emailCard, waitFor } from "../../apps/server/src/commands/approvalReview.fixture.ts";

async function proveAllowAll() {
  const app = boot();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await app.startBot();
    const body = "Please review the attached schedule.\n".repeat(50);
    app.post("first", emailCard("First draft", body));
    app.post("second", emailCard("Second draft", body));
    app.post("third", emailCard("Third draft", body));
    const page = await browser.newPage({ viewport: { width: 390, height: 620 } });
    try {
      await page.goto(`${app.base}/b/${botId}`);
      const group = page.locator(".msg.card.group");
      const allow = page.getByRole("button", { name: "Allow all 3", exact: true });
      await allow.focus();
      assert.equal(await allow.isVisible(), true);
      app.post("late", emailCard("New draft after review", body));
      const decline = await app.command({ type: "card.answer", botId, itemId: "first", answer: { type: "decline" } });
      assert.equal(decline.ok, true);
      await group.getByText("You said no to this one", { exact: true }).waitFor();
      const lateTitle = group.getByText("New draft after review", { exact: true }).first();
      const focused = await page.evaluate(() => document.activeElement?.textContent?.trim());
      if (focused?.startsWith("Allow all") && (await lateTitle.count())) {
        assert.ok((await lateTitle.evaluate((title) => title.getBoundingClientRect().bottom)) < 0);
      }
      await page.keyboard.press("Enter");
      await waitFor(() => app.chitti.log.state().cards.second?.status === "answered");
      assert.equal(app.chitti.log.state().cards.third?.status, "answered");
      assert.equal(app.chitti.log.state().cards.late?.status, "open");
      await group.waitFor({ state: "detached" });

      app.post("next", emailCard("Another draft", body));
      await page.getByRole("button", { name: "Allow all 2", exact: true }).waitFor();
      const blindCopy = emailCard("Draft with a blind copy", "The exact words.");
      if (blindCopy.about?.kind !== "email") throw new Error("Expected an email card");
      blindCopy.about.email.bcc = ["hidden@example.test"];
      app.post("blind-copy", blindCopy);
      const review = page.getByRole("button", { name: "1 new, review", exact: true });
      await review.waitFor();
      assert.equal(await group.getByText("Draft with a blind copy", { exact: true }).count(), 0);
      await review.click();
      await group.getByText("Bcc", { exact: true }).waitFor();
      await group.getByText("hidden@example.test", { exact: true }).waitFor();
      await page.getByRole("button", { name: "Allow all 3", exact: true }).waitFor();
    } finally {
      await page.close();
    }
  } finally {
    await browser.close();
    await app.close();
  }
}

await proveAllowAll();
console.log("ok: Allow all leaves a new draft open and Review shows its Bcc before adding it");
