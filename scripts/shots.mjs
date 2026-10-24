import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { root } from "./checkout.mjs";

const [base = "http://127.0.0.1:5465", ...paths] = process.argv.slice(2);
const out = join(root, ".verify", "shots");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const sizes = [
  { name: "desk", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
];
for (const theme of ["light", "dark"])
  for (const size of sizes) {
    const ctx = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      isMobile: size.isMobile,
      hasTouch: size.hasTouch,
      deviceScaleFactor: size.deviceScaleFactor ?? 2,
    });
    await ctx.addInitScript((t) => localStorage.setItem("chitti-theme", t), theme);
    const page = await ctx.newPage();
    for (const path of paths.length ? paths : ["/"]) {
      await page.goto(base + path);
      await page.waitForTimeout(900);
      const file = join(out, `${size.name}-${theme}${path.replace(/\W+/g, "-")}.png`.replace(/-+\.png$/, ".png"));
      await page.screenshot({ path: file });
      console.log(file);
    }
    await ctx.close();
  }
await browser.close();
