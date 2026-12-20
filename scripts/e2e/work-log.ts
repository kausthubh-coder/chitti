import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium, firefox } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { seedLab } from "../../apps/server/src/seed/lab.ts";

const out = resolve(".agents/reports/grok-runtime/memory");
mkdirSync(out, { recursive: true });
const engine = process.argv[2] === "firefox" ? "firefox" : "chrome";
const browser = await (engine === "chrome"
  ? chromium.launch({ channel: "chrome", headless: true })
  : firefox.launch({ headless: true }));
try {
  for (const theme of ["light", "dark"] as const)
    for (const width of [390, 1440]) {
      const prefix = `${engine}-${theme}-${width}`;
      const home = mkdtempSync(join(tmpdir(), "chitti-work-log-"));
      const chitti = createChitti({
        home,
        toolsBaseUrl: "http://127.0.0.1:0",
        harnesses: { codex: new FakeHarness("codex") },
        sharedSkills: join(home, "skills"),
      });
      seedLab(chitti.log);
      const server = startHttp({
        port: 0,
        host: "127.0.0.1",
        webDist: resolve("apps/web/dist"),
        version: "test",
        chitti,
        whoIs: trustLocal,
      });
      const ctx = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        colorScheme: theme,
      });
      try {
        const base = `http://127.0.0.1:${server.port}`;
        const page = await ctx.newPage();
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.message));
        page.setDefaultTimeout(6000);
        await ctx.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);
        await page.goto(`${base}/memory`);
        const button = (name: string | RegExp) => page.getByRole("button", { name });
        const scope = (name: string) => page.getByRole("tab", { name, exact: true }).click();
        const entry = page.locator(".fact").filter({ hasText: "Booked Tue" });
        await scope("errands");
        assert.equal(await entry.count(), 0);
        await button(/Work log 1/).click();
        await entry.waitFor();
        await button("View original reply").click();
        await entry.locator(".work-source blockquote").filter({ hasText: "It's on your calendar." }).waitFor();
        assert.equal(await page.locator("blockquote").count(), 1);
        await page.screenshot({ path: join(out, `${prefix}-source.png`) });
        assert(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth <= innerWidth &&
              [...document.querySelectorAll(".work-source,.memory-filter, .memory-kind")].every(
                (e) => e.getBoundingClientRect().right <= innerWidth + 1,
              ),
          ),
        );
        await button("Hide original reply").click();
        const search = page.getByRole("searchbox", { name: "Search work log" });
        await search.fill("unrelated");
        await page.getByText("No matches in this list.").waitFor();
        await search.fill("PATEL booked");
        await entry.waitFor();
        const menu = async (name: string) => {
          await page.locator(".fact").first().hover();
          await page
            .getByRole("button", { name: /Actions for/ })
            .first()
            .click();
          await page.getByRole("menuitem", { name, exact: true }).click();
        };
        await menu("Pin");
        await entry.locator(".src").filter({ hasText: "pinned" }).waitFor();
        await menu("Edit or move");
        await page.getByLabel("Move fact to").selectOption("team");
        await page.getByText(/All bots will be able/).waitFor();
        await page.screenshot({ path: join(out, `${prefix}-edit.png`) });
        await page.getByLabel("Move fact to").selectOption("errands");
        await page.getByLabel("Edit fact").fill("Booked Tue at a different time with Dr. Patel.");
        await page.getByRole("button", { name: "Save", exact: true }).click();
        await page.getByText(/Edited report/).waitFor();
        assert.equal(await button("View original reply").count(), 0);
        await scope("Everyone");
        assert.equal(await entry.count(), 0);
        await scope("errands");
        await entry.waitFor();
        await menu("Forget");
        await button(/Work log 0/).waitFor();
        assert.equal(await entry.count(), 0);
        assert.deepEqual(errors, []);
        console.log(`ok ${prefix} report, original reply, filter, pin, move warning, correction, unlink, forget`);
      } finally {
        await ctx.close();
        server.stop(true);
        await chitti.close();
        rmSync(home, { recursive: true, force: true });
      }
    }
} finally {
  await browser.close();
}
