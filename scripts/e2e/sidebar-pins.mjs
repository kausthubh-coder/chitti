import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, firefox } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const env = readEnv();
const base = `http://127.0.0.1:${env.PORT_WEB}`;
assert.equal(env.CHITTI_HARNESS, "fake");
assert.equal(env.CHITTI_HOME, join(root, ".chitti-dev"));
assert.equal((await (await fetch(`${base}/api/health`)).json()).version, "dev");
const out = join(root, ".verify", "sidebar");
mkdirSync(out, { recursive: true });

for (const engine of [chromium, firefox]) {
  const browser = await engine.launch(engine === chromium ? { channel: "chrome" } : {});
  const errors = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    page.setDefaultTimeout(6500);
    page.on("pageerror", (err) => errors.push(err.message));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const bots = page.locator(".side .bot");
    const row = (id) => bots.filter({ has: page.locator(".nm b", { hasText: new RegExp(`^${id}$`) }) });
    const open = async (id) => {
      await page.goto(`${base}/b/${id}`);
      await button(`${id}: details`).first().click();
    };
    await page.goto(`${base}/b/errands`);
    await bots.nth(5).waitFor();
    const alerts = await bots
      .filter({ has: page.locator(".tm.need") })
      .locator(".nm b")
      .allTextContents();
    const quiet = await bots
      .filter({ hasNot: page.locator(".tm.need") })
      .locator(".nm b")
      .allTextContents();
    assert(alerts.length >= 2 && quiet.length >= 1, "Use a seeded lab with at least two alerts and one other bot");
    const [first, second] = alerts;
    const muted = quiet.at(-1);
    const pinOrder = () =>
      bots
        .filter({ has: page.locator(".sidepin") })
        .locator(".nm b")
        .allTextContents();
    await open(second);
    await button("Pin").click();
    await row(second).locator(".sidepin").waitFor();
    await open(first);
    await button("Pin").click();
    await row(first).locator(".sidepin").waitFor();
    assert.deepEqual(await pinOrder(), [second, first]);
    const peer = await ctx.newPage();
    await peer.goto(`${base}/settings`);
    await peer.locator(".side .sidepin").nth(1).waitFor();
    await row(first).focus();
    await page.keyboard.press("Alt+ArrowUp");
    await page.waitForFunction((id) => document.querySelector(".side .bot .nm b")?.textContent === id, first);
    assert.deepEqual(await pinOrder(), [first, second]);
    await peer.waitForFunction((id) => document.querySelector(".side .bot .nm b")?.textContent === id, first);
    await row(second).dragTo(row(first));
    await page.waitForFunction((id) => document.querySelector(".side .bot .nm b")?.textContent === id, second);
    assert.deepEqual(await pinOrder(), [second, first]);
    await page.screenshot({ path: join(out, `${engine.name()}-pins.png`) });
    await button("Hide from sidebar").click();
    await page.locator(".sidebar-settings .meta").filter({ hasText: "Hidden" }).waitFor();
    assert.equal(await row(first).count(), 1);
    assert.equal(await row(first).locator(".tm.need").count(), 1);
    await button("Show in sidebar").click();
    await open(muted);
    await button("Hide from sidebar").click();
    await row(muted).waitFor({ state: "detached" });
    await page.reload();
    await button("Show hidden bots (1)").click();
    await row(muted).click();
    await button(`${muted}: details`).first().click();
    await button("Show in sidebar").click();
    await button("Show hidden bots (1)").waitFor({ state: "detached" });
    await page.reload();
    await row(muted).waitFor();
    assert.equal(await bots.count(), 6);
    assert.deepEqual(await pinOrder(), [second]);
    assert.deepEqual(errors, []);
    console.log(
      "PASS",
      engine.name(),
      "pinning, within-status reordering, cross-tab update, alert visibility, hide and restore",
    );
  } finally {
    await browser.close();
  }
}
