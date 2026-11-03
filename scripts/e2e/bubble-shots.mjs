import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

const [base = "http://127.0.0.1:5022", out = ".verify/bubble", only = ""] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const SIZES = [
  { name: "desk", width: 1440, height: 900, deviceScaleFactor: 2 },
  { name: "phone", width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
];
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
const errors = [];
const settle = (page) => page.waitForTimeout(600);

for (const theme of ["light", "dark"])
  for (const size of SIZES) {
    if (only && !`${size.name}-${theme}`.includes(only)) continue;
    const ctx = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      isMobile: size.isMobile,
      hasTouch: size.hasTouch,
      deviceScaleFactor: size.deviceScaleFactor,
      permissions: ["microphone"],
    });
    await ctx.addInitScript((t) => {
      localStorage.setItem("chitti-theme", t);
      localStorage.setItem("chitti-glass", "bubble");
    }, theme);
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${size.name}-${theme}: ${e.message}`));
    page.on(
      "console",
      (m) => m.type() === "error" && errors.push(`${size.name}-${theme}: ${m.text()} ${m.location().url}`),
    );
    const shot = async (name) => {
      await page.waitForTimeout(700);
      await settle(page);
      await page.screenshot({ path: join(out, `${size.name}-${theme}-${name}.png`) });
    };
    await page.goto(`${base}/b/school`);
    await page.waitForSelector(".comp");
    await shot("chat");
    await page.locator(".comp textarea").fill("Send this please");
    await shot("chat-typing");
    await page.locator(".comp textarea").fill("");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await shot("plus-menu");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.goto(`${base}/settings`);
    await shot("settings");
    await page.goto(`${base}/connections`);
    await page.getByRole("switch").first().scrollIntoViewIfNeeded();
    await shot("connections-switch");
    await page.goto(`${base}/b/infra`);
    await shot("card-approval");
    await page.route("**/api/calls*", () => {});
    await page.goto(`${base}/b/school`);
    await page.waitForSelector(".comp");
    await page.getByRole("button", { name: /^Call / }).click();
    await page.waitForSelector(".callctl");
    await shot("call-controls");
    await page.getByRole("button", { name: "Mute" }).click();
    await shot("call-muted");
    await page.unroute("**/api/calls*");
    await page.goto(`${base}/b/school`);
    await page.waitForSelector(".comp");
    if (size.name === "desk") {
      await page.keyboard.press("Control+k");
      await page.waitForSelector(".pal");
      await shot("search");
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "You", exact: true }).click();
      await page.waitForSelector(".youmenu");
      await shot("you-menu");
      await page.keyboard.press("Escape");
      await page.mouse.click(900, 500);
      await page.locator(".msg").nth(1).hover();
      await page.locator(".msg").nth(1).click({ button: "right" });
      await shot("tapback");
      await page.keyboard.press("Escape");
    }
    await page.goto(`${base}/`);
    await page.getByRole("button", { name: "New bot" }).first().click();
    await page.waitForSelector(".sheet");
    await shot("new-bot-sheet");
    await ctx.close();
  }
await browser.close();
console.log(errors.length ? errors.join("\n") : "no errors");
