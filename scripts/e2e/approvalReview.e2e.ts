import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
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

const [scenario = "all", widthArg = "390", theme = "light", shots] = process.argv.slice(2);
const width = Number(widthArg);

async function proveFollowup(kind: "group" | "weekly" | "contrast") {
  const app = boot();
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await app.startBot();
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } });
    await page.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);
    const screenshot = async (name: string) => {
      if (!shots) return;
      mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: join(shots, `web-${width}-${theme}-${name}.png`) });
    };
    const answer = async (itemId: string, type: "approve" | "decline") =>
      assert.equal((await app.command({ type: "card.answer", botId, itemId, answer: { type } })).ok, true);
    if (kind === "group") {
      app.post("first", emailCard("First draft", "Can we move the meeting to Friday?"));
      app.post("second", emailCard("Second draft", "Here are the minutes from today."));
      await page.goto(`${app.base}/b/${botId}`);
      await page.getByRole("button", { name: "Allow all 2", exact: true }).waitFor();
      await answer("second", "decline");
      const dropped = page.getByText("You said no to this one", { exact: true });
      await dropped.waitFor({ timeout: 3000 });
      await page.locator(".chat").getByText("First draft", { exact: true }).first().waitFor();
      await dropped.scrollIntoViewIfNeeded();
      await screenshot("one-dropped");
      await page.getByRole("button", { name: "Send", exact: true }).click();
      await waitFor(() => app.chitti.log.state().cards.first?.close?.answer?.type === "approve");
    } else {
      const count = kind === "weekly" ? 52 : 2;
      for (let i = 0; i < count; i++) {
        app.post(`draft-${i}`, emailCard(`Draft ${i}`, "Can we confirm the date?"));
        await answer(`draft-${i}`, i % 2 ? "approve" : "decline");
      }
      await page.goto(`${app.base}/approvals`);
      const approved = page.locator(".appr").getByText("Approved", { exact: true }).first();
      await approved.waitFor();
      if (kind === "weekly") {
        const totals = page.locator(".approvals .stats span");
        const older = page.getByRole("button", { name: "Older", exact: true });
        assert.equal(await page.locator(".appr").count(), 50);
        assert.deepEqual(await totals.allTextContents(), ["26 approved this week", "26 denied"]);
        await screenshot("weekly-history");
        await older.click();
        await page.getByRole("button", { name: /Draft 0\b/ }).waitFor();
        await older.waitFor({ state: "detached" });
        assert.equal(await page.locator(".appr").count(), 52);
        assert.deepEqual(await totals.allTextContents(), ["26 approved this week", "26 denied"]);
      } else {
        const contrast = await approved.evaluate((el) => {
          const canvas = new OffscreenCanvas(1, 1);
          const pixel = canvas.getContext("2d")!;
          const luminance = (color: string) => {
            pixel.clearRect(0, 0, 1, 1);
            pixel.fillStyle = color;
            pixel.fillRect(0, 0, 1, 1);
            const [r, g, b] = [...pixel.getImageData(0, 0, 1, 1).data].map((channel) => {
              const value = channel / 255;
              return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
          };
          let background = "rgb(255, 255, 255)";
          for (let parent = el.parentElement; parent; parent = parent.parentElement) {
            const color = getComputedStyle(parent).backgroundColor;
            if (color !== "rgba(0, 0, 0, 0)") {
              background = color;
              break;
            }
          }
          const [hi, lo] = [luminance(getComputedStyle(el).color), luminance(background)].sort((a, b) => b - a);
          return (hi! + 0.05) / (lo! + 0.05);
        });
        assert.ok(contrast >= 4.5, `Approved contrast in ${theme} theme is ${contrast.toFixed(2)}:1, needs 4.5:1`);
        await screenshot("approved-label");
      }
    }
  } finally {
    await browser.close();
    await app.close();
  }
}

if (scenario === "all" || scenario === "review") {
  await proveAllowAll();
  console.log("ok: Allow all leaves a new draft open and Review shows its Bcc before adding it");
}
for (const kind of ["group", "weekly", "contrast"] as const) {
  if (scenario !== "all" && scenario !== kind) continue;
  await proveFollowup(kind);
  console.log(`ok: ${kind} (${width}, ${theme})`);
}
