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
const out = join(root, ".verify", "chat-find");
mkdirSync(out, { recursive: true });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const state = async () => await (await fetch(`${base}/api/state`)).json();
const prefix = `Week ${Date.now()}`;
for (const suffix of ["first", "second"]) {
  const res = await fetch(`${base}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      commandId: crypto.randomUUID(),
      command: { type: "chat.send", botId: "errands", text: `reply: ${prefix} **summary** [${suffix}] 東京` },
    }),
  });
  assert((await res.json()).ok);
  const deadline = Date.now() + 8000;
  for (;;) {
    const current = (await state()).bots.errands;
    if (
      !current.turn &&
      current.items.some((item) => item.kind === "bot" && item.text.includes(prefix) && item.text.includes(suffix))
    )
      break;
    assert(Date.now() < deadline, `No answer for ${suffix}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
async function run(browser, width, theme) {
  const page = await browser.newPage({ viewport: { width, height: width < 700 ? 844 : 910 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(7500);
  const tag = `${browser.browserType().name()}-${width}-${theme}`;
  const shot = async (name) => page.screenshot({ path: join(out, `${tag}-${name}.png`), animations: "disabled" });
  let blocked = false;
  const windows = () => [
    { id: "example", label: "weekly", usedPercent: blocked ? 17 : 73, resetsAt: Date.now() + 3.5 * 86400000 },
  ];
  await page.route("**/api/subscriptions", (route) =>
    route.fulfill({
      json: {
        subscriptions: [
          {
            id: "codex",
            harness: "codex",
            name: "Codex",
            account: null,
            plan: null,
            signedIn: true,
            windows: windows(),
            backAt: null,
          },
        ],
        found: [],
      },
    }),
  );
  await page.route("**/api/usage", (route) =>
    route.fulfill({
      json: {
        codex: {
          blocked: false,
          windows: windows(),
          share: { mine: 14, unknown: 2, friend: 40, parts: [{ who: "errands", pct: 14 }] },
        },
        claude: { windows: [], blocked: false },
        tokensToday: 23100,
        heat: Array(84).fill(0),
        heatStart: Date.now() - 83 * 86400000,
      },
    }),
  );
  try {
    await page.addInitScript((t) => localStorage.setItem("chitti-theme", t), theme);
    await page.goto(`${base}/b/errands`);
    const input = page.getByLabel("Message errands", { exact: true });
    await input.waitFor();
    await page.locator(".mrow:not(.me)").filter({ hasText: prefix }).filter({ hasText: "[second]" }).first().waitFor();
    await input.fill("Keep my words");
    if (width < 700) {
      await button(page, "errands: details").click();
      await button(page, "Search").click();
    } else {
      await page.keyboard.press("Control+f");
    }
    const search = page.getByLabel("Search this chat");
    await search.waitFor();
    const selected = page.locator('article[data-found="true"]');
    const status = page.locator(".find-chat [role=status]");
    await search.fill(`${prefix} summary`);
    await status.filter({ hasText: "1 of 2" }).waitFor();
    await selected.filter({ hasText: "[second]" }).waitFor();
    await search.press("Enter");
    await selected.filter({ hasText: "[first]" }).waitFor();
    assert.equal(await status.textContent(), "2 of 2");
    await button(page, "Older match").click();
    await selected.filter({ hasText: "[second]" }).waitFor();
    await button(page, "Newer match").click();
    await selected.filter({ hasText: "[first]" }).waitFor();
    await search.fill(".*should-be-literal[");
    await status.filter({ hasText: "No matches" }).waitFor();
    assert.equal(await selected.count(), 0);
    await search.fill("東京");
    await selected.first().waitFor();
    assert(await page.locator(".find-chat").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
    await shot("match");
    await search.press("Escape");
    await search.waitFor({ state: "detached" });
    assert.equal(await selected.count(), 0);
    assert.equal(await input.inputValue(), "Keep my words");
    if (width >= 700) {
      await button(page, "errands: details").click();
      await button(page, "Search").click();
      await search.waitFor();
      await button(page, "Close search").click();
    }
    await page.goto(`${base}/usage`);
    const optimize = button(page, "Optimize usage");
    await optimize.click();
    await page.locator("#usage-suggestions").filter({ hasText: "14%" }).waitFor();
    assert.match(await page.locator(".optimize").textContent(), /73% used with 50%/);
    assert.equal(await page.locator(".optimize").evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true);
    await shot("usage");
    await button(page, "Open errands").click();
    await input.waitFor();
    blocked = true;
    await page.goto(`${base}/usage`);
    await page.getByText("17%", { exact: true }).first().waitFor();
    assert.equal(await optimize.count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS", tag, "search, formatting, literal punctuation, navigation, preserved draft and weekly hints");
  } catch (e) {
    await shot("failure");
    console.error(errors);
    throw e;
  } finally {
    await page.close();
  }
}
const initial = (await state()).bots.errands.bot.models;
for (const engine of [chromium, firefox]) {
  const browser = await engine.launch(engine === chromium ? { channel: "chrome" } : {});
  try {
    for (const width of [1440, 390]) for (const theme of ["light", "dark"]) await run(browser, width, theme);
  } finally {
    await browser.close();
  }
}
assert.deepEqual((await state()).bots.errands.bot.models, initial);
