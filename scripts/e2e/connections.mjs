import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, firefox } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5492";
const env = readEnv() ?? {};
const api = `http://127.0.0.1:${env.PORT ?? 5092}`;
const home = env.CHITTI_HOME ?? join(root, ".chitti-dev");
const out = join(root, ".agents", "reports", "connections");
mkdirSync(out, { recursive: true });
const TOKEN = `cf-lab-${Date.now().toString(36)}-secret`;
const BAD_TOKEN = `bad-${Date.now().toString(36)}`;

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
  await page.getByText("Add a connection").first().waitFor();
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
        await page.locator(".addsheet").getByRole("button", { name: "Back" }).click();
        await page.getByLabel("Search apps or paste an MCP server address").fill("https://mcp.tokenserver.example/mcp");
        await page.getByRole("button", { name: /mcp\.tokenserver\.example/ }).click();
        await page.getByText("Use a token instead").or(page.getByText("Sign in instead")).waitFor();
        await settle(page);
        await page.screenshot({ path: join(out, `${prefix}-add-server.png`) });
        assert.deepEqual(errors, [], `${prefix}: page errors`);
        await browser.close();
        ok(`shots ${prefix}`);
      }
    }
  }
}

async function journeys() {
  const { browser, context, page, errors } = await open(chromium, 1440, "light");
  await page.getByRole("button", { name: /Add a connection/ }).click();
  await page.getByLabel("Search apps or paste an MCP server address").fill("cloud");
  await page
    .locator(".addsheet")
    .getByRole("button", { name: /^Cloudflare/ })
    .click();
  await page.getByLabel("Cloudflare token", { exact: true }).fill(BAD_TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("alert").waitFor();
  await page.screenshot({ path: join(out, "journey-cloudflare-refused.png") });
  assert.equal(await account("cf", "main"), null, "a refused token saved an account");
  ok("refused Cloudflare token saved nothing");

  await page.getByLabel("Cloudflare token", { exact: true }).fill(TOKEN);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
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
  ok("Cloudflare connected with a pasted token and given to research");

  const tab = context.waitForEvent("page");
  await row(page, "Gmail · school").getByRole("button", { name: "Reconnect" }).click();
  const signIn = await tab;
  await signIn.waitForURL(/\/api\/connections\/callback\?/);
  await signIn
    .getByText(/connected|ready/i)
    .first()
    .waitFor();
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

  assert.deepEqual(errors, []);
  await browser.close();

  for (const file of ["events.sqlite", "events.sqlite-wal"].map((f) => join(home, f)).filter(existsSync)) {
    assert.ok(!readFileSync(file).includes(TOKEN), `${file} holds the token`);
    assert.ok(!readFileSync(file).includes(BAD_TOKEN), `${file} holds the refused token`);
  }
  let found = "";
  try {
    found = execFileSync("rg", ["-l", "--hidden", "--no-ignore", "-a", TOKEN, home, out], { encoding: "utf8" }).trim();
  } catch (error) {
    if (error.status !== 1) throw error;
  }
  assert.equal(found, "", `the token is in ${found}`);
  ok("the token appears nowhere in the data folder or the evidence");
}

const only = process.argv[3];
if (only !== "journeys") await shots();
if (only !== "shots") await journeys();
