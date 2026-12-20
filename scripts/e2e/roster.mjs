import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const [base = `http://127.0.0.1:${readEnv().PORT_WEB}`] = process.argv.slice(2);
const api = `http://127.0.0.1:${readEnv().PORT}`;
const out = join(root, ".agents", "reports", "roster");
mkdirSync(out, { recursive: true });
const state = await (await fetch(`${api}/api/state`)).json();
const bots = Object.values(state.bots);
assert(bots.length > 3, "needs the lab seed: more than three bots");

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  for (const scheme of ["light", "dark"]) {
    const desk = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: scheme });
    await desk.addInitScript((value) => localStorage.setItem("chitti-theme", value), scheme);
    const errors = [];
    desk.on("pageerror", (error) => errors.push(error.message));
    await desk.goto(`${base}/`);
    await desk.waitForURL(/\/b\/[a-z][a-z0-9-]*$/);
    const pins = desk.locator(".side .pins .pin");
    await pins.first().waitFor();
    assert.equal(await pins.count(), 3);
    assert.equal(await desk.locator(".side").getByText("Today", { exact: true }).count(), 0);
    const listed = await desk.locator(".side .bot").count();
    assert.equal(listed + 3, bots.length);
    const need = desk.locator(".side .bot .ln.need");
    assert((await need.count()) > 0, "a bot that needs him shows it in its preview");
    assert.match(await need.first().textContent(), /^Needs you · ./);
    const before = desk.url();
    await pins.nth(1).click();
    await desk.waitForURL((url) => url.href !== before && /\/b\/[a-z][a-z0-9-]*$/.test(url.pathname));
    await desk.locator('.side .pins .pin[aria-current="true"]').nth(0).waitFor();
    assert.equal(await pins.nth(1).getAttribute("aria-current"), "true");
    await desk.screenshot({ path: join(out, `1440-${scheme}.png`) });
    await desk.goto(`${base}/today`);
    await desk.waitForURL(/\/b\/[a-z][a-z0-9-]*$/);
    assert.deepEqual(errors, []);
    await desk.close();

    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: scheme, hasTouch: true });
    await phone.addInitScript((value) => localStorage.setItem("chitti-theme", value), scheme);
    await phone.goto(`${base}/`);
    const phonePins = phone.locator(".pins .pin");
    await phonePins.first().waitFor();
    assert.equal(await phonePins.count(), 3);
    assert.equal(await phone.getByText("Today", { exact: true }).count(), 0);
    assert.match(await phone.locator(".bot .ln.need").first().textContent(), /^Needs you · ./);
    await phone.waitForFunction(() => {
      const lens = document.querySelector(".pdock .bubli-lens")?.getBoundingClientRect();
      const tab = document.querySelector('.pdock [aria-current="page"]')?.getBoundingClientRect();
      return lens && tab && Math.abs(lens.x - tab.x) < 1;
    });
    const botsTab = phone.locator(".pdock").getByRole("button", { name: /^\d+ ?Bots, [1-9]\d* waiting$/ });
    assert.equal(await botsTab.getAttribute("aria-current"), "page");
    await phone.screenshot({ path: join(out, `390-${scheme}.png`) });
    await phonePins.first().click();
    await phone.waitForURL(/\/b\/[a-z][a-z0-9-]*$/);
    await phone.close();
    console.log(`ok     ${scheme}: three pinned faces, Needs you previews, no Today, /today falls back to home`);
  }
} finally {
  await browser.close();
}
