import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { root } from "../checkout.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5465";
const out = join(root, ".verify", "e2e");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const shot = async (name) => {
  await page.screenshot({ path: join(out, `${name}.png`) });
  console.log(`shot   ${name}.png`);
};
const step = (msg) => console.log(`ok     ${msg}`);

await page.goto(`${base}/b/inbox`);
await page.locator(".opt", { hasText: "LinkedIn Job Alerts" }).click();
await page.locator(".msg.me", { hasText: "B. LinkedIn Job Alerts" }).waitFor();
await page.locator(".msg", { hasText: "Got it: Kausthubh picked B: LinkedIn Job Alerts." }).waitFor({ timeout: 15000 });
step("inbox: answered the question, saw the echo and the bot's follow-up");
await shot("1-inbox-answered");

await page.goto(`${base}/b/school`);
await page.locator(".screen img.shot").waitFor({ timeout: 10000 });
await page.getByRole("button", { name: "Take over", exact: true }).click();
await page.getByRole("dialog", { name: "You have the Mac" }).waitFor();
await page.locator(".macscreen.connected").waitFor({ timeout: 15000 });
await shot("1b-school-take-over");
await page.getByRole("button", { name: "Give back to school" }).click();
await page.locator(".steps", { hasText: /You had the Mac for \d+:\d\d, then gave it back/ }).waitFor();
step("school: live screen in the card, took over the Mac over Screen Sharing, gave it back");

await page.goto(`${base}/b/infra`);
await page.getByRole("button", { name: "Pay $12.20", exact: true }).click();
await page.locator(".steps", { hasText: "You approved $12.20" }).waitFor();
await page.locator(".msg", { hasText: "Kausthubh approved. Go ahead." }).waitFor({ timeout: 15000 });
step("infra: approved the payment card");
await shot("2-infra-approved");

await page.getByRole("button", { name: "New bot" }).first().click();
await page.getByPlaceholder("money").fill("money");
await page.getByPlaceholder(/Track subscriptions/).fill("Track subscriptions and bills.");
await page.getByRole("button", { name: "Gmail", exact: true }).click();
await shot("3-new-bot-sheet");
await page.getByRole("button", { name: "Create money" }).click();
await page.waitForURL(`${base}/b/money`);
await page.getByLabel("Message money").fill("Find my Netflix receipts and plan what to cancel");
await page.keyboard.press("Enter");
await page.locator(".msg.me", { hasText: "Find my Netflix receipts" }).waitFor();
await page.locator(".typing, .steps").first().waitFor();
await shot("4-money-working");
await page.locator(".msg:not(.me)", { hasText: "Got it: Find my Netflix receipts" }).waitFor({ timeout: 15000 });
step("money: created from the sheet, answered a message");
await shot("5-money-answered");

await page.keyboard.press("Control+k");
await page.getByRole("textbox", { name: "Search" }).fill("dentist");
await page.keyboard.press("Enter");
await page.waitForURL(`${base}/b/errands`);
step("Ctrl K: searched 'dentist', Enter opened errands");

const order = await page.locator(".side .bot .nm b").allTextContents();
console.log(`order  ${order.join(", ")}`);
await shot("6-errands");
await browser.close();
