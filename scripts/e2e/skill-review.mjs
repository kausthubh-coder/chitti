import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const env = readEnv();
const base = `http://127.0.0.1:${env.PORT_WEB}`;
assert.equal(env.CHITTI_HARNESS, "fake");
assert.equal(resolve(env.CHITTI_HOME), resolve(root, ".chitti-dev"));
assert.equal((await (await fetch(`${base}/api/health`)).json()).version, "dev");
const lab = join(env.CHITTI_HOME, "lab-skills");
mkdirSync(lab, { recursive: true });
const folder = mkdtempSync(join(lab, "会議-ノート-"));
const key = basename(folder);
const out = join(root, ".verify", "skill-review");
mkdirSync(out, { recursive: true });
const bot = async () => (await (await fetch(`${base}/api/state`)).json()).bots.errands;
const before = await bot();
assert(before);
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.setDefaultTimeout(6000);
const shot = async (name) => page.screenshot({ path: join(out, `${name}.png`), animations: "disabled" });
const button = (name, el = page) => el.getByRole("button", { name, exact: true });
const details = async (el = page) => {
  await el
    .getByRole("button", { name: /errands: details/i })
    .first()
    .click();
  await button("Skills", el).click();
};
const open = async () => {
  await details();
  await button("Add skills", page.locator(".skillset h3")).click();
  await page.getByLabel("Search skills").fill("会議 ノート");
  await page.locator(".skopt").filter({ hasText: key }).click();
  await page.locator(".skreview li").filter({ hasText: "SKILL.md" }).waitFor();
};
try {
  writeFileSync(join(folder, "SKILL.md"), "---\ndescription: Make a meeting note.\n---\nPrivate fixture content");
  mkdirSync(join(folder, "reference"));
  writeFileSync(join(folder, "reference", "notes.txt"), "Private fixture text");
  const initial = await fetch(`${base}/api/skills/review?name=${encodeURIComponent(key)}`);
  assert.equal(
    initial.status,
    200,
    'Start the seeded fake server with CHITTI_SHARED_SKILLS="$PWD/.chitti-dev/lab-skills"',
  );
  assert(!(await initial.text()).includes("Private fixture"));
  await page.goto(`${base}/b/errands`);
  await open();
  const review = page.locator(".skreview");
  assert.equal(await review.locator("li").count(), 2);
  assert((await review.textContent()).includes("reference/notes.txt"));
  await shot("before");
  assert.deepEqual((await bot()).bot.skills, before.bot.skills);
  writeFileSync(join(folder, "second.md"), "Edited after review");
  await button("Add skill").click();
  await page.locator(".skillset [role=alert]").filter({ hasText: "files changed" }).waitFor();
  assert.deepEqual((await bot()).bot.skills, before.bot.skills);
  console.log("PASS stale skill review was rejected");
  await button("Back", review).click();
  await page.locator(".skopt").filter({ hasText: key }).click();
  await review.getByText("second.md", { exact: true }).waitFor();
  await button("Add skill").click();
  await page.locator(".skopt.on").filter({ hasText: key }).waitFor();
  assert.deepEqual((await bot()).bot.apps, before.bot.apps);
  assert.deepEqual((await bot()).bot.skills, [...before.bot.skills, key]);
  assert.equal((await bot()).items.length, before.items.length);
  await button("Done choosing skills").click();
  const stale = await context.newPage();
  stale.setDefaultTimeout(6500);
  stale.on("pageerror", (e) => errors.push(e.message));
  await stale.setViewportSize({ width: 390, height: 844 });
  await stale.goto(`${base}/b/errands`);
  await details(stale);
  await button(`Rename ${key}`, stale).click();
  await stale.getByLabel("Display name", { exact: true }).fill("Old edit");
  assert(await stale.locator(".skrename").evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await button(`Rename ${key}`).click();
  const newName = "తరగతి గమనికలు";
  await page.getByLabel("Display name", { exact: true }).fill(newName);
  await button("Save name").click();
  await page.locator(".skrow b").filter({ hasText: newName }).waitFor();
  await shot("renamed");
  await button("Save name", stale).click();
  await stale.locator(".skrename [role=alert]").filter({ hasText: "renamed elsewhere" }).waitFor();
  await stale.screenshot({ path: join(out, "conflict.png"), animations: "disabled" });
  assert.equal((await bot()).bot.skillTitles.find((v) => v.name === key).title, newName);
  await button("Cancel", stale.locator(".skrename")).click();
  await stale.locator(".skrow b").filter({ hasText: newName }).waitFor();
  await stale.close();
  writeFileSync(join(folder, "SKILL.md"), "---\ndescription: Updated fixture.\n---\nEdited instructions");
  await page.reload();
  await details();
  await page.locator(".skrow").filter({ hasText: "Updated fixture." }).filter({ hasText: newName }).waitFor();
  console.log("PASS rename conflicts, Unicode name saved after library update and refresh");
  await button("Back to errands").click();
  await button("Close", page.locator("aside.pane")).first().click();
  const message = page.getByLabel("Message errands", { exact: true });
  await message.fill("/గమనికలు");
  await page.getByRole("option").filter({ hasText: newName }).filter({ hasText: key }).click();
  assert.equal((await message.inputValue()).trim(), `/${key}`);
  await message.fill("/会議");
  const option = page.getByRole("option").filter({ hasText: key });
  await option.waitFor();
  await option.click();
  assert.equal((await message.inputValue()).trim(), `/${key}`);
  await message.fill("");
  await details();
  await button(`Remove ${key}`).click();
  await button(`Remove ${key}`).waitFor({ state: "detached" });
  assert.deepEqual((await bot()).bot.skills, before.bot.skills);
  assert(!(await bot()).bot.skillTitles?.some((v) => v.name === key));
  console.log("PASS live folder review, confirmed attachment, same app access, Unicode command and removal");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => localStorage.setItem("chitti-theme", "dark"));
  await page.goto(`${base}/b/errands`);
  await page.reload();
  await open();
  await review.scrollIntoViewIfNeeded();
  assert(await review.evaluate((el) => el.scrollWidth <= el.clientWidth + 1));
  await shot("phone");
  await button("Back", review).click();
  assert.deepEqual((await bot()).bot.skills, before.bot.skills);
  assert.deepEqual(errors, []);
  console.log("PASS mobile review, back and untouched skill list");
} catch (e) {
  await shot("failure");
  console.error(errors);
  throw e;
} finally {
  await browser.close();
  if (!(await bot()).bot.skills.includes(key)) rmSync(folder, { recursive: true, force: true });
}
