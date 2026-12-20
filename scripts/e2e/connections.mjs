import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, firefox } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5492";
const env = readEnv() ?? {};
const api = `http://127.0.0.1:${env.PORT ?? 5092}`;
const out = join(root, ".agents", "reports", "connections");
mkdirSync(out, { recursive: true });

const view = () => fetch(`${api}/api/connections`).then((r) => r.json());
const state = () => fetch(`${api}/api/state`).then((r) => r.json());
const account = async (app, name) =>
  (await view()).apps.find((a) => a.key === app)?.accounts.find((a) => a.name === name) ?? null;
const ok = (step) => console.log(`ok ${step}`);

async function open(browserType, width, theme) {
  const browser = await browserType.launch(browserType === chromium ? { channel: "chrome", headless: true } : {});
  const context = await browser.newContext({
    viewport: { width, height: width === 390 ? 844 : 900 },
    colorScheme: theme,
  });
  await context.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/connections`);
  await row(page, "Gmail · school").waitFor();
  await page.waitForTimeout(400);
  return { browser, context, page, errors };
}

const settle = (page) => page.waitForTimeout(450);
const row = (page, title) => page.locator(".acct").filter({ has: page.getByText(title, { exact: true }) });

async function shots() {
  for (const [label, browserType] of [
    ["chromium", chromium],
    ["firefox", firefox],
  ]) {
    for (const theme of ["light", "dark"]) {
      for (const width of [390, 1440]) {
        const { browser, page, errors } = await open(browserType, width, theme);
        const prefix = `${label}-${width}-${theme}`;
        const wide = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
        assert.equal(wide, false, `${prefix}: the page scrolls sideways`);
        await page.screenshot({ path: join(out, `${prefix}-list.png`) });
        await row(page, "PostHog").locator("button.pr").click();
        await page.getByText("PostHog answered with an error").last().waitFor();
        await row(page, "PostHog").scrollIntoViewIfNeeded();
        await settle(page);
        await page.screenshot({ path: join(out, `${prefix}-failing.png`) });
        await page.getByRole("button", { name: /Add a connection/ }).click();
        await settle(page);
        await page.screenshot({ path: join(out, `${prefix}-add.png`) });
        await page
          .locator(".addsheet")
          .getByRole("button", { name: /^Cloudflare/ })
          .click();
        await settle(page);
        await page.screenshot({ path: join(out, `${prefix}-add-cloudflare.png`) });
        assert.deepEqual(errors, [], `${prefix}: page errors`);
        await browser.close();
        ok(`shots ${prefix}`);
      }
    }
  }
}

async function journeys() {
  const { browser, context, page, errors } = await open(chromium, 1440, "light");
  await context.route("https://connect.example.test/authorize/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<h1>Lab sign-in</h1>" }),
  );
  await page.getByRole("button", { name: /Add a connection/ }).click();
  await page.getByLabel("Search apps").fill("cloud");
  await page
    .locator(".addsheet")
    .getByRole("button", { name: /^Cloudflare/ })
    .click();
  assert.equal(await page.getByLabel(/token/i).count(), 0);
  await page.getByLabel("Account name").fill("main");
  const newTab = context.waitForEvent("page");
  await page.getByRole("button", { name: "Sign in to Cloudflare" }).click();
  const cloudflareSignIn = await newTab;
  await cloudflareSignIn.waitForURL("https://connect.example.test/authorize/**");
  await cloudflareSignIn.getByRole("heading", { name: "Lab sign-in" }).waitFor();
  await cloudflareSignIn.close();
  await page.getByText("Cloudflare is connected").waitFor();
  const research = page.locator(".adddone").getByRole("button", { name: "research", exact: true });
  assert.equal(await research.getAttribute("aria-pressed"), "false");
  await research.click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".adddone button[aria-pressed]")].some(
      (b) => b.textContent === "research" && b.getAttribute("aria-pressed") === "true",
    ),
  );
  await page.screenshot({ path: join(out, "journey-cloudflare-connected.png") });
  const cf = await account("cf", "main");
  assert.equal(cf?.health, "working");
  assert.ok((await state()).bots.research.bot.apps.includes("cf"), "research did not get Cloudflare");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await row(page, "Cloudflare").waitFor();
  ok("Cloudflare's fake hosted link opened, the account appeared, and research got access");

  const tab = context.waitForEvent("page");
  await row(page, "Gmail · school").getByRole("button", { name: "Reconnect" }).click();
  const signIn = await tab;
  await signIn.waitForURL("https://connect.example.test/authorize/**");
  await signIn.getByRole("heading", { name: "Lab sign-in" }).waitFor();
  await signIn.close();
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForFunction(
    () =>
      ![...document.querySelectorAll(".acct")].some(
        (el) => el.textContent?.includes("Gmail · school") && el.textContent?.includes("Reconnect"),
      ),
    null,
    { timeout: 30_000 },
  );
  assert.equal((await account("gmail", "school"))?.health, "working");
  assert.equal(await row(page, "Gmail · school").getByText("Finish signing in").count(), 0, "stale sign-in note");
  await row(page, "Gmail · school").scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(out, "journey-gmail-reconnected.png") });
  ok("Gmail school reconnected in one tap under the same name");

  await row(page, "PostHog").locator("button.pr").click();
  await page.getByRole("button", { name: "Check now" }).click();
  await page.getByRole("button", { name: "Check now" }).waitFor();
  assert.equal((await account("posthog", "main"))?.health, "failing");
  await page.screenshot({ path: join(out, "journey-posthog-failing.png") });
  ok("PostHog stays Failing after Check now");

  await row(page, "Cloudflare").locator("button.pr").click();
  await page.getByRole("button", { name: "Remove account" }).click();
  await page.screenshot({ path: join(out, "journey-remove-confirm.png") });
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await row(page, "Cloudflare").waitFor({ state: "detached" });
  assert.equal(await account("cf", "main"), null);
  const kept = Object.values((await state()).bots).filter(({ bot }) =>
    bot.apps.some((a) => a === "cf" || a.startsWith("cf/")),
  );
  assert.deepEqual(kept, [], "a bot kept Cloudflare");
  ok("Cloudflare removed and taken from every bot");

  const bot = `account-proof-${Date.now().toString(36)}`;
  const created = await fetch(`${api}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      commandId: crypto.randomUUID(),
      command: { type: "bot.create", id: bot, about: "", apps: ["gmail/personal"] },
    }),
  }).then((response) => response.json());
  assert.equal(created.ok, true);
  await page.goto(`${base}/b/${bot}`);
  const composer = page.getByLabel(`Message ${bot}`);
  const until = async (predicate) => {
    const deadline = Date.now() + 15_000;
    for (;;) {
      if (predicate(await state())) return;
      assert.ok(Date.now() < deadline, "The bot did not finish the expected account step");
      await page.waitForTimeout(150);
    }
  };
  const send = async (message) => {
    await until(({ bots }) => !bots[bot]?.turn);
    await composer.fill(message);
    await composer.press("Enter");
  };
  await send('account_tools: {"app":"gmail/personal","what":"list messages"}');
  await until(({ bots }) =>
    bots[bot].items.some((item) => item.kind === "bot" && item.text.includes("gmail/personal/GMAIL_FETCH_EMAILS")),
  );
  await send(
    'use_account: {"tool":"gmail/personal/GMAIL_FETCH_EMAILS","why":"Read the lab inbox","arguments":{"max_results":1}}',
  );
  await until(({ activity }) =>
    activity.some(
      (use) => use.botId === bot && use.tool === "gmail/personal/GMAIL_FETCH_EMAILS" && use.outcome === "allowed",
    ),
  );
  await send(
    'use_account: {"tool":"gmail/personal/GMAIL_SEND_EMAIL","why":"Send the lab preview","arguments":{"recipient_email":"reader@example.test","subject":"Lab preview","body":"Please review this lab message.","include_signature":false}}',
  );
  await page.getByText("Please review this lab message.", { exact: true }).waitFor();
  assert.equal(
    (await state()).activity.filter((use) => use.botId === bot && use.tool === "gmail/personal/GMAIL_SEND_EMAIL")
      .length,
    0,
  );
  await page.screenshot({ path: join(out, "journey-gmail-approval.png") });
  await page.getByRole("button", { name: "Don't", exact: true }).click();
  await page
    .getByText(/Kausthubh said no/)
    .last()
    .waitFor();
  ok("lab bot discovered tools, read Gmail, and showed an email preview before send approval");
  assert.deepEqual(errors, []);
  await browser.close();
}

const only = process.argv[3];
if (only !== "journeys") await shots();
if (only !== "shots") await journeys();
