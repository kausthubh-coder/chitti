import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, firefox } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const env = readEnv();
const base = `http://127.0.0.1:${env.PORT_WEB}`;
const api = `http://127.0.0.1:${env.PORT}`;
assert.equal(env.CHITTI_HOME, join(root, ".chitti-dev"));
assert.equal((await (await fetch(`${api}/api/health`)).json()).version, "dev");
const out = join(root, ".agents", "reports", "roster");
mkdirSync(out, { recursive: true });

const pin = async (botId, pinned) =>
  (
    await fetch(`${api}/api/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ commandId: randomUUID(), command: { type: "bot.pin", botId, pinned } }),
    })
  ).json();
const bots = Object.keys((await (await fetch(`${api}/api/state`)).json()).bots);
assert(bots.length >= 5, "needs the lab seed");
const refusal = "You can pin 3 chats. Unpin one first.";

for (const engine of process.argv[2] === "firefox" ? [firefox] : [chromium]) {
  const browser = await engine.launch(engine === chromium ? { channel: "chrome" } : {});
  try {
    for (const width of [1440, 390])
      for (const scheme of ["light", "dark"]) {
        for (const id of bots) await pin(id, false);
        const ctx = await browser.newContext({
          viewport: { width, height: width === 390 ? 844 : 900 },
          colorScheme: scheme,
          reducedMotion: "reduce",
        });
        await ctx.addInitScript((value) => localStorage.setItem("chitti-theme", value), scheme);
        const page = await ctx.newPage();
        page.setDefaultTimeout(6500);
        const errors = [];
        page.on("pageerror", (error) => errors.push(error.message));
        await page.goto(width === 390 ? `${base}/` : `${base}/settings`);
        const list = page.getByRole("complementary", { name: "Chats" });
        const rows = list.locator(".bot");
        const pins = list.locator(".pin");
        const row = (id) => list.locator(`[data-chat="${id}"]`);
        const spot = list.locator('[data-kind="spot"]');
        const waiting = list.locator('.bot[data-state="need"]');
        await spot.waitFor();
        assert.equal(await list.locator("[data-row]").count(), bots.length);
        assert.equal(await pins.count(), 0);
        const shot = (name) => page.screenshot({ path: join(out, `${engine.name()}-${width}-${scheme}-${name}.png`) });
        await shot("spot");
        const line = await waiting.evaluateAll((all) => all.map((el) => el.dataset.chat));
        const first = await spot.getAttribute("data-row");
        let paid = false;
        const narrow = width === 1440 ? await page.addStyleTag({ content: ".cx { --list: 220px !important; }" }) : null;
        for (const next of [...line, null]) {
          if ((await spot.getAttribute("data-row")) === "infra") {
            await page.waitForTimeout(150);
            assert.deepEqual(await spot.locator(".answers button").allTextContents(), ["Don't pay", "Pay $12.20"]);
            assert.deepEqual((await spot.locator(".facts").textContent()).split("\n"), [
              "$12.20 · Visa 4242",
              "dash.cloudflare.com",
              "Started by routine Renewals",
            ]);
            assert.equal((await spot.locator(".facts").boundingBox()).height, 3 * 19);
            if (narrow) assert.equal((await list.boundingBox()).width, 220);
            await shot("payment");
            paid = true;
          }
          await spot.getByRole("button", { name: /^Skip / }).click();
          await (next
            ? list.locator(`[data-kind="spot"][data-row="${next}"]`).waitFor()
            : spot.waitFor({ state: "detached" }));
        }
        assert(paid, "the plain payment was never at the top");
        await narrow?.evaluate((style) => style.remove());
        assert.deepEqual(
          (await waiting.evaluateAll((all) => all.map((el) => el.dataset.chat))).toSorted(),
          [first, ...line].toSorted(),
        );
        await shot("0-pins");
        const choose = async (id, item) => {
          await row(id).click({ button: "right" });
          await page.getByRole("menuitem", { name: item, exact: true }).click();
        };
        const order = await rows.evaluateAll((all) => all.map((el) => el.dataset.chat));
        const picked = order.slice(-3);
        for (const [index, id] of picked.entries()) {
          await choose(id, "Pin");
          await pins.nth(index).waitFor();
          if (index === 0) await shot("1-pin");
        }
        assert.deepEqual(
          await rows.evaluateAll((all) => all.map((el) => el.dataset.chat)),
          order.filter((id) => !picked.includes(id)),
        );
        await shot("3-pins");
        await choose(order[0], "Pin");
        await page.getByRole("alert").filter({ hasText: refusal }).waitFor();
        await page.keyboard.press("Escape");
        assert.equal(await pins.count(), 3);
        assert.deepEqual(await pin(order[0], true).then(({ ok, error }) => ({ ok, error })), {
          ok: false,
          error: refusal,
        });
        await choose(picked[1], "Unpin");
        await pins.nth(2).waitFor({ state: "detached" });
        await choose(picked[1], "Hide until it needs you");
        await row(picked[1]).waitFor({ state: "detached" });
        await list.getByRole("button", { name: "Undo" }).click();
        await row(picked[1]).waitFor();
        await row(picked[0]).focus();
        await page.keyboard.press("End");
        assert.equal(
          await page.evaluate(() => document.activeElement.dataset.chat),
          await rows.last().getAttribute("data-chat"),
        );
        await rows.first().click();
        await page.waitForURL(/\/b\/[a-z][a-z0-9-]*$/);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        assert.deepEqual(errors, []);
        await ctx.close();
        console.log(
          `ok     ${engine.name()} ${width} ${scheme}: one bot in front, skip, 0, 1 and 3 pins, fourth refused, unpin, hide and undo, keyboard, open a chat`,
        );
      }
  } finally {
    await browser.close();
  }
}
for (const id of bots) await pin(id, false);
