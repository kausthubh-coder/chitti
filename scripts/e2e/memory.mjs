import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5433";
const out = join(root, ".agents", "reports", "memory");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const runId = Date.now().toString(36);
let n = 0;
try {
  for (const theme of ["light", "dark"]) {
    for (const width of [390, 1440]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        colorScheme: theme,
      });
      await context.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const prefix = `${width}-${theme}`;
      const text = `Office hours use Monday afternoons, verification ${runId}-${++n}.`;
      await page.goto(`${base}/memory`);
      await page.getByRole("tab", { name: "school", exact: true }).click();
      await page.getByLabel("Add a fact", { exact: true }).fill(text);
      await page.getByLabel("Add a fact", { exact: true }).press("Enter");
      let row = page.locator(".fact").filter({ hasText: text });
      const act = async (name) => {
        await row.getByRole("button", { name: /^Actions for/ }).click();
        await page.getByRole("menuitem", { name, exact: true }).click();
      };
      await act("Edit or move");
      await page.getByLabel("Move fact to").selectOption("team");
      await page.screenshot({ path: join(out, `${prefix}-memory-move.png`) });
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await row.waitFor({ state: "hidden" });
      await page.getByRole("tab", { name: "Everyone", exact: true }).click();
      row = page.locator(".fact").filter({ hasText: text });
      await row.waitFor();
      await act("Pin");
      await row.getByRole("button", { name: /^Actions for/ }).click();
      await page.getByRole("menuitem", { name: "Unpin", exact: true }).waitFor();
      await page.keyboard.press("Escape");
      await page.screenshot({ path: join(out, `${prefix}-memory-moved.png`) });
      await act("Forget");
      await row.waitFor({ state: "hidden" });
      console.log(`ok ${prefix}: added, moved school to Everyone, pinned, deleted`);

      await page.goto(`${base}/b/school`);
      await page.getByRole("button", { name: "school: details", exact: true }).click();
      const instructions = `Read the live course page before reporting a deadline. Verification ${runId}-${prefix}.`;
      await page.getByLabel("Instructions", { exact: true }).fill(instructions);
      await page.getByRole("button", { name: "Save instructions", exact: true }).click();
      await page.getByRole("status").filter({ hasText: "Saved" }).waitFor();
      assert.equal(await page.locator(".pane textarea.about").count(), 0);
      assert.equal(await page.getByRole("button", { name: "Save instructions", exact: true }).count(), 0);
      const addSkills = page.getByRole("button", { name: "Add skills", exact: true, expanded: false });
      const searchSkills = page.getByRole("searchbox", { name: "Search skills", exact: true });
      await addSkills.waitFor();
      assert.equal(await searchSkills.count(), 0);
      await page.locator(".pane").evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.screenshot({ path: join(out, `${prefix}-bot-instructions.png`) });
      const generated = readFileSync(join(readEnv().CHITTI_HOME, "bots", "school", "AGENTS.md"), "utf8");
      assert.ok(generated.includes(instructions));
      await addSkills.click();
      await searchSkills.waitFor();
      await page.getByRole("button", { name: "Done choosing skills", exact: true, expanded: true }).click();
      await searchSkills.waitFor({ state: "detached" });
      await addSkills.waitFor();
      console.log(
        `ok ${prefix}: instructions saved and read back from AGENTS.md; Save hidden once saved, About not in edit, skills picker closed`,
      );

      await page.goto(`${base}/today`);
      if (width === 390) await page.getByRole("button", { name: "Bots", exact: true }).click();
      await page.getByRole("button", { name: "New bot", exact: true }).click();
      await page.locator(".new-bot .setup-more > summary").click();
      await page.getByRole("combobox", { name: "Template", exact: true }).selectOption("study");
      const name = `memory-${runId}-${n}`;
      await page.getByPlaceholder("money", { exact: true }).fill(name);
      await page.locator("summary").filter({ hasText: "Read another bot's memory" }).click();
      await page.locator(".sheet .skills").getByRole("button", { name: "school", exact: true }).click();
      await page.screenshot({ path: join(out, `${prefix}-new-bot.png`) });
      await page.getByRole("button", { name: `Create ${name}`, exact: true }).click();
      await page.waitForURL(`${base}/b/${name}`);
      const state = await page.evaluate(() => fetch("/api/state").then((r) => r.json()));
      assert.equal(state.bots[name].bot.template, "study");
      assert.deepEqual(state.bots[name].bot.memoryFrom, ["school"]);
      console.log(`ok ${prefix}: created Study template bot reading school's memory`);
      const cleanup = await page.evaluate(
        async (botId) =>
          fetch("/api/commands", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ commandId: crypto.randomUUID(), command: { type: "bot.delete", botId } }),
          }).then((response) => response.json()),
        name,
      );
      assert.equal(cleanup.ok, true);
      assert.deepEqual(errors, []);
      await context.close();
    }
  }
} finally {
  await browser.close();
}
