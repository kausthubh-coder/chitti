import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { root } from "../checkout.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5433";
const out = join(root, ".agents", "reports", "plugins");
mkdirSync(out, { recursive: true });
const state = async () => (await fetch(`${base}/api/state`)).json();
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${base}/connections`);
  await page.getByRole("heading", { name: /Plugins/ }).waitFor();

  if ((await state()).plugins.t3) {
    await page.getByRole("button", { name: "Turn off T3 Code" }).click();
    await page.getByRole("button", { name: "Turn on T3 Code" }).waitFor();
  }
  assert.notEqual((await state()).plugins.t3, true);
  await page.getByRole("button", { name: "Turn on T3 Code" }).click();
  await page.getByRole("button", { name: "Turn off T3 Code" }).waitFor();
  assert.equal((await state()).plugins.t3, true);
  console.log("ok  T3 Code turned on");

  await page.getByRole("button", { name: /^T3 Code/ }).click();
  const chip = page.locator(".botpick").getByRole("button", { name: "school", exact: true });
  if ((await chip.getAttribute("aria-pressed")) === "true") await chip.click();
  await page.waitForFunction(
    async (url) => !(await (await fetch(url)).json()).bots.school.bot.apps.includes("plugin.t3"),
    `${base}/api/state`,
  );
  await chip.click();
  await page.waitForFunction(
    async (url) => (await (await fetch(url)).json()).bots.school.bot.apps.includes("plugin.t3"),
    `${base}/api/state`,
  );
  assert.equal(await chip.getAttribute("aria-pressed"), "true");
  console.log("ok  school can use T3 Code");

  await page.getByRole("button", { name: "Never: Merge a pull request with T3 Code" }).click();
  await page.waitForFunction(
    async (url) => (await (await fetch(url)).json()).rules["plugin.t3:send"] === "never",
    `${base}/api/state`,
  );
  await page.getByRole("button", { name: "Ask: Merge a pull request with T3 Code" }).click();
  console.log("ok  merge rule set to Never, then back to Ask");

  for (const theme of ["light", "dark"])
    for (const width of [390, 1440]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        colorScheme: theme,
      });
      await context.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);
      const shot = await context.newPage();
      await shot.goto(`${base}/connections`);
      await shot.getByRole("button", { name: /^T3 Code/ }).click();
      await shot.getByRole("button", { name: /^T3 Code/ }).scrollIntoViewIfNeeded();
      await shot.waitForTimeout(300);
      await shot.screenshot({ path: join(out, `plugins-${width}-${theme}.png`) });
      await context.close();
    }
  console.log(`ok  screenshots in ${out}`);
} finally {
  await browser.close();
}
