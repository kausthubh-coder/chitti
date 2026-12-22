import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { root } from "../checkout.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5465";
const out = join(root, ".verify", "e2e");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
page.setDefaultTimeout(8000);
await page.addInitScript(() => {
  delete Window.prototype.devicePixelRatio;
  delete window.devicePixelRatio;
});
page.on("pageerror", (error) => {
  console.error(`crash  ${error.message}`);
  process.exit(1);
});
const shot = async (name) => {
  await page.screenshot({ path: join(out, `${name}.png`) });
  console.log(`shot   ${name}.png`);
};
const step = (msg) => console.log(`ok     ${msg}`);

await page.goto(`${base}/b/inbox`);
await page.locator(".cop", { hasText: "LinkedIn Job Alerts" }).click();
await page.locator(".cfold", { hasText: "Unsubscribe from which?" }).getByText("LinkedIn Job Alerts").waitFor();
await page.locator(".msg", { hasText: "Kausthubh picked B: LinkedIn Job Alerts." }).waitFor({ timeout: 15000 });
step("inbox: answered the question, saw the settled line and the bot's follow-up");
await shot("1-inbox-answered");

const saved = await (
  await page.request.post(`${base}/api/bots/school/files?name=browser-proof.html`, {
    headers: { "x-chitti": "1" },
    data: "<!doctype html><title>Browser verification</title><style>body{font:24px system-ui;padding:48px}button{font:inherit;padding:20px}</style><h1>Browser verification</h1><button onclick=\"this.textContent='Click reached the browser'\">Continue</button>",
  })
).json();
const version = await (await page.request.get(`${base}/api/browsers/school/cdp/json/version`)).json();
const botBrowser = await chromium.connectOverCDP(version.webSocketDebuggerUrl);
const botPage = await botBrowser.contexts()[0].newPage();
await botPage.goto(`${base}/api/bots/school/page/${saved.path}`);
await page.goto(`${base}/b/school`);
await page.getByLabel("Message school").fill("blocked: The portal wants a code.");
await page.keyboard.press("Enter");
const need = page.locator(".acard").filter({ hasText: "The portal wants a code." });
await need.locator(".cshot img").waitFor({ timeout: 10000 });
await need.getByRole("button", { name: "Take over", exact: true }).click();
const takeOver = page.getByRole("dialog", { name: "You have the screen" });
await takeOver.waitFor();
const held = need.filter({ hasText: "You have the screen." });
await held.locator(".cshot img").waitFor({ timeout: 5000 });
step("school: the card keeps showing the live page while the screen is open beside the chat");
await page.reload();
await held.getByRole("button", { name: "Open screen" }).click();
await takeOver.waitFor({ timeout: 5000 });
step("school: after a restart, opening the screen he holds gives him the page in one tap");
const cardId = await page.evaluate(async () => {
  const { cards } = await (await fetch("/api/state")).json();
  return Object.keys(cards).find((id) => cards[id].card.reason === "The portal wants a code.");
});
await page.goto(`${base}/screen/school?mode=take&item=${cardId}&screen=tab`);
await takeOver.waitFor({ timeout: 5000 });
step("school: the notification's Take over gives him the page in one tap after a cold start");
await page.goto(`${base}/b/school`);
await held.getByRole("button", { name: "Open screen" }).click();
await takeOver.waitFor({ timeout: 5000 });
await page.locator(".viewer .vpage img").waitFor({ timeout: 15000 });
const target = await botPage.getByRole("button", { name: "Continue", exact: true }).boundingBox();
const viewport = await botPage.evaluate(() => ({ width: innerWidth, height: innerHeight }));
const image = await page.locator(".viewer .vpage img").boundingBox();
await page.mouse.click(
  image.x + ((target.x + target.width / 2) / viewport.width) * image.width,
  image.y + ((target.y + target.height / 2) / viewport.height) * image.height,
);
await botPage.getByRole("button", { name: "Click reached the browser", exact: true }).waitFor();
await shot("1b-school-take-over");
await takeOver.getByRole("button", { name: "Hand back", exact: true }).click();
await takeOver.waitFor({ state: "hidden" });
await page
  .getByRole("dialog", { name: "school's browser" })
  .getByRole("button", { name: "Close", exact: true })
  .click();
await need.waitFor({ state: "hidden" });
await page.waitForFunction(
  async () => {
    const response = await fetch("/api/state");
    if (!response.ok) return false;
    const { leases } = await response.json();
    return leases["browser:school"]?.holder !== "you";
  },
  undefined,
  { polling: 100, timeout: 10000 },
);
await page
  .locator(".mrow:not(.me) .msg", { hasText: /Kausthubh took over for \d+ seconds/ })
  .waitFor({ timeout: 15000 });
step(
  "school: take-over click reached Chrome, Hand back released the browser, closed the card and reached the same turn",
);
await botPage.close();
await botBrowser.close();

await page.goto(`${base}/b/infra`);
await page.getByRole("button", { name: "Pay $12.20", exact: true }).click();
await page.locator(".cfold", { hasText: "You said yes to $12.20" }).waitFor();
await page
  .locator(".msg", { hasText: 'Kausthubh allowed "Pay $12.20 to renew kausthubh.dev?" once.' })
  .waitFor({ timeout: 15000 });
step("infra: approved the payment card");
await shot("2-infra-approved");

await page.getByRole("button", { name: "New bot" }).first().click();
await page.getByPlaceholder("money").fill("money");
await page.getByPlaceholder(/Track subscriptions/).fill("Track subscriptions and bills.");
await page
  .locator(".new-bot")
  .getByRole("button", { name: /^Accounts/ })
  .click();
await page.getByRole("button", { name: "Gmail", exact: true }).click();
await shot("3-new-bot-sheet");
await page.getByRole("button", { name: "Create money" }).click();
await page.waitForURL(`${base}/b/money`);
await page.getByLabel("Message money").fill("Find my Netflix receipts and plan what to cancel");
await page.keyboard.press("Enter");
await page.locator(".mrow.me .msg", { hasText: "Find my Netflix receipts" }).waitFor();
await page.locator(".live-line, .mrow:not(.me) .msg").first().waitFor();
await shot("4-money-working");
await page.locator(".mrow:not(.me) .msg", { hasText: "Got it: Find my Netflix receipts" }).waitFor({ timeout: 15000 });
step("money: created from the sheet, answered a message");
await shot("5-money-answered");

await page.keyboard.press("Control+k");
await page.getByRole("textbox", { name: "Search bots and messages" }).fill("dentist");
await page.locator(".hit", { hasText: "errands" }).first().waitFor();
await page.keyboard.press("Enter");
await page.waitForURL(`${base}/b/errands`);
step("Ctrl K: searched 'dentist', Enter opened errands");

const order = await page.locator(".side .bot .nm b").allTextContents();
console.log(`order  ${order.join(", ")}`);
await shot("6-errands");
await browser.close();
