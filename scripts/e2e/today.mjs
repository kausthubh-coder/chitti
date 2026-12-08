import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const [base = `http://127.0.0.1:${readEnv().PORT_WEB}`] = process.argv.slice(2);
const api = `http://127.0.0.1:${readEnv().PORT}`;
const out = join(root, ".agents", "reports", "today");
mkdirSync(out, { recursive: true });
const state = async () => (await fetch(`${api}/api/state`)).json();
const until = async (check) => {
  for (let i = 0; i < 40; i++) {
    if (check(await state())) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("timed out waiting for the server");
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/`);
  await page.waitForURL(/\/today$/);
  console.log("ok     / opens Today");

  const tko = page.locator(".tko");
  assert.match(await tko.locator(".tko-h").textContent(), /school\s*· moodle\.school\.edu/);
  assert.equal(await tko.locator(".held").textContent(), "school has the screen");
  console.log("ok     take-over card names school, moodle.school.edu and who has the screen");

  await page.locator(".titem", { hasText: "didn't finish" }).getByRole("button", { name: "Dismiss" }).click();
  await until((s) => Object.keys(s.failedRuns ?? {}).length === 0);
  await page.waitForFunction(() => !document.body.textContent.includes("didn't finish"));
  console.log("ok     Dismiss sent run.dismiss and the failed run left Today");

  const before = Number(await page.locator(".todayrow .count").textContent());
  await page.getByRole("button", { name: "Pay $12.20", exact: true }).click();
  await until((s) =>
    Object.values(s.cards).some((c) => c.card.type === "approval" && c.card.action === "pay" && c.status !== "open"),
  );
  await page.waitForFunction(() => !document.body.textContent.includes("Pay $12.20 to renew"));
  assert.equal(Number(await page.locator(".todayrow .count").textContent()), before - 1);
  console.log("ok     paying from Today closed infra's card and the count dropped");

  await page.locator(".twork", { hasText: "research" }).click();
  assert.match(await page.locator(".jpanel .jtask").textContent(), /laptop stand/);
  await page.keyboard.press("Escape");
  console.log("ok     a working bot opens its job panel");

  await page
    .locator(".titem", { hasText: "Unsubscribe from which?" })
    .getByRole("button", { name: "Open chat" })
    .click();
  await page.waitForURL(/\/b\/inbox$/);
  console.log("ok     Open chat opens the bot's chat");

  await page.goto(`${base}/today`);
  await tko.getByRole("button", { name: "Take over" }).click();
  await until((s) => s.leases["browser:school"]?.holder === "you");
  await page.keyboard.press("Escape");
  await page.goto(`${base}/today`);
  await page.waitForFunction(() => document.querySelector(".tko .held")?.textContent === "You have the screen");
  await page.screenshot({ path: join(out, "you-have-the-screen.png") });
  await page.locator(".twork", { hasText: "school" }).click();
  const panel = page.locator(".jpanel");
  await panel.getByRole("button", { name: "Give back" }).waitFor();
  assert.equal(await panel.getByRole("button", { name: "I approved it" }).count(), 0);
  await page.keyboard.press("Escape");
  console.log("ok     the job panel offers Give back while he has the screen");
  await tko.getByRole("button", { name: "Give back" }).click();
  await until((s) => s.leases["browser:school"]?.holder !== "you");
  console.log("ok     Take over, then Give back from Today");

  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
