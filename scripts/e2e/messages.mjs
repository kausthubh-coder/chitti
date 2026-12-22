import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { root } from "../checkout.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5465";
const out = join(root, ".verify", "messages");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const step = (msg) => console.log(`ok     ${msg}`);
const lastBot = (page) => page.locator(".mrow:not(.me)").last();
const lastMine = (page) => page.locator(".mrow.me").last();

const shot = async (page, name) => {
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(out, `${name}.png`) });
  console.log(`shot   ${name}.png`);
};
if (!process.env.SKIP_JOURNEY) {
  const desk = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

  await desk.goto(`${base}/b/errands`);
  await lastBot(desk).hover();
  await lastBot(desk).getByRole("button", { name: "React" }).click();
  await desk.getByRole("toolbar", { name: "React" }).waitFor();
  await shot(desk, "desk-light-1-tapback");
  await desk.getByRole("button", { name: "React ❤️" }).click();
  await lastBot(desk).locator(".rx", { hasText: "❤️" }).waitFor();
  step("reacted ❤️ to errands' message from the hover action");
  await shot(desk, "desk-light-2-reacted");

  await desk.getByLabel("Message errands").fill("Thanks");
  await desk.keyboard.press("Enter");
  await lastBot(desk).locator(".msg", { hasText: "Got it: Thanks" }).waitFor({ timeout: 15000 });
  const booked = desk.locator(".mrow:not(.me)", { hasText: "Booked Tue Oct 28 at 4:30" });
  await booked.hover();
  await booked.getByRole("button", { name: "Reply" }).click();
  await desk.locator(".rp", { hasText: "Booked Tue Oct 28" }).waitFor();
  await desk.getByLabel("Message errands").fill("Can you move it to Thursday instead?");
  await shot(desk, "desk-light-3-reply-composer");
  await desk.keyboard.press("Enter");
  await lastMine(desk).locator(".qt", { hasText: "Booked Tue Oct 28" }).waitFor();
  await desk.locator(".rp").waitFor({ state: "detached" });
  step("replied to errands' message; the sent bubble carries the quote and the composer cleared");
  await lastBot(desk)
    .locator(".msg", { hasText: "Got it: Can you move it to Thursday instead?" })
    .waitFor({ timeout: 15000 });
  await shot(desk, "desk-light-4-sent-reply");

  await desk.getByLabel("Message errands").fill("react 👍 book the oil change for Saturday");
  await desk.keyboard.press("Enter");
  await desk
    .locator(".mrow.me", { hasText: "book the oil change" })
    .locator(".rx", { hasText: "👍" })
    .waitFor({ timeout: 15000 });
  await lastBot(desk)
    .locator(".msg", { hasText: "On it: book the oil change for Saturday" })
    .waitFor({ timeout: 15000 });
  step("errands reacted 👍 to my message through its react tool");
  await shot(desk, "desk-light-5-bot-reacted");

  await desk.getByLabel("Message errands").fill("reply: Booked Saturday 10am at Jiffy Lube on Hillsborough St.");
  await desk.keyboard.press("Enter");
  const answered = lastBot(desk).filter({ hasNotText: "reply:" }).filter({ hasText: "Booked Saturday 10am" });
  await answered.waitFor({ timeout: 15000 });
  assert.equal(await answered.locator(".qt").count(), 0);
  step("errands replied right below my message through its reply tool, so no quote repeats it");
  await shot(desk, "desk-light-6-bot-replied");

  await desk.locator(".mrow.me .qt", { hasText: "Booked Tue Oct 28" }).click();
  await desk.locator(".mrow.flash", { hasText: "Booked Tue Oct 28 at 4:30" }).waitFor();
  step("tapping a quote scrolls to the original and highlights it");
  await shot(desk, "desk-light-7-original-highlighted");

  await desk
    .locator(".mrow:not(.me)", { hasText: "Booked Tue Oct 28 at 4:30" })
    .locator(".msg")
    .first()
    .click({ button: "right" });
  await desk.locator(".cmenu.mm").waitFor();
  await desk.getByRole("button", { name: "Remove ❤️" }).click();
  await desk
    .locator(".mrow:not(.me)", { hasText: "Booked Tue Oct 28 at 4:30" })
    .locator(".rx")
    .first()
    .waitFor({ state: "detached" });
  step("right-click opened the tapback with Reply and Copy; picking ❤️ again took it back");

  await lastBot(desk).hover();
  await lastBot(desk).getByRole("button", { name: "React" }).click();
  await desk.getByRole("button", { name: "React ❓" }).click();
  await lastBot(desk).locator(".msg", { hasText: "Sorry, that was unclear" }).waitFor({ timeout: 15000 });
  step("a ❓ on errands' reply started a turn, and errands explained");
  for (const thing of ["milk", "stamps", "a birthday card for Amma", "AA batteries", "printer paper", "dish soap"]) {
    await fetch(`${base}/api/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        commandId: crypto.randomUUID(),
        command: { type: "chat.send", botId: "errands", text: `Also add ${thing} to the list` },
      }),
    });
    await lastBot(desk)
      .locator(".msg", { hasText: `Also add ${thing}` })
      .waitFor({ timeout: 15000 });
  }
  await desk.close();
}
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
    await ctx.addInitScript((t) => {
      localStorage.setItem("chitti-theme", t);
    }, theme);
    const page = await ctx.newPage();
    const name = `${size.name}-${theme}`;
    await fetch(`${base}/api/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        commandId: crypto.randomUUID(),
        command: { type: "chat.read", botId: "errands", readAt: Date.now() - 20 * 60_000 },
      }),
    });
    await page.goto(`${base}/b/errands`);
    await page.locator(".mrow").first().waitFor();
    await shot(page, `${name}-chat`);
    const target = page.locator(".mrow.me", { hasText: "book the oil change" }).locator(".msg");
    await target.scrollIntoViewIfNeeded();
    if (size.hasTouch) {
      const box = await target.boundingBox();
      await target.dispatchEvent("pointerdown", {
        pointerType: "touch",
        clientX: box.x + 20,
        clientY: box.y + 10,
        isPrimary: true,
      });
      await page.waitForTimeout(600);
      await target.dispatchEvent("pointerup", { pointerType: "touch" });
    } else await target.click({ button: "right" });
    await page.getByRole("toolbar", { name: "React" }).waitFor();
    await shot(page, `${name}-tapback`);
    await page.getByRole("button", { name: "More emoji" }).click();
    await shot(page, `${name}-tapback-more`);
    await page.locator(".cmenu.mm").getByRole("button", { name: "Reply" }).click();
    await page.locator(".rp").waitFor();
    await shot(page, `${name}-reply-composer`);
    await page.getByRole("button", { name: "Remove quote" }).click();
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const attach = page.getByRole("button", { name: "Photos and files" });
    await attach.waitFor();
    const width = await page.locator(".cmenu", { has: attach }).evaluate((el) => el.getBoundingClientRect().width);
    step(`${name}: + menu is ${Math.round(width)}px wide`);
    await shot(page, `${name}-plus-menu`);
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await page.locator(".hd ~ .scroll").evaluate((el) => el.scrollTo({ top: 0 }));
    await page.getByRole("button", { name: "Jump to latest" }).waitFor();
    await shot(page, `${name}-jump`);
    await page.getByRole("button", { name: "Jump to latest" }).click();
    await page.getByRole("button", { name: "Jump to latest" }).waitFor({ state: "detached" });
    step(`${name}: long chat shows Jump to latest when scrolled up, and it scrolls back down`);
    await page.goto(`${base}/b/inbox`);
    await page.getByRole("button", { name: "inbox: details", exact: true }).click();
    await page.getByRole("button", { name: "Routines", exact: true }).click();
    const routine = page.getByRole("button", { name: /^Morning cleanup\b/ });
    await routine.scrollIntoViewIfNeeded();
    await routine.waitFor();
    await shot(page, `${name}-routine`);
    await ctx.close();
  }
await browser.close();
