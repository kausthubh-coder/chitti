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

const out = resolve(".agents/reports/grok-runtime/activity");
mkdirSync(out, { recursive: true });
const engine = process.argv[2] === "firefox" ? "firefox" : "chrome";
const browser = await (engine === "chrome"
  ? chromium.launch({ channel: "chrome", headless: true })
  : firefox.launch({ headless: true }));
try {
  for (const theme of ["light", "dark"] as const)
    for (const width of [390, 1440]) {
      const prefix = `${engine}-${theme}-${width}`;
      const home = mkdtempSync(join(tmpdir(), "chitti-activity-"));
      const reservation = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
      const port = reservation.port;
      const chitti = createChitti({
        home,
        toolsBaseUrl: `http://127.0.0.1:${port}`,
        harnesses: { codex: new FakeHarness("codex", 4200, 45), claude: new FakeHarness("claude", 12) },
        sharedSkills: join(home, "skills"),
      });
      seedLab(chitti.log);
      reservation.stop();
      const server = startHttp({
        port,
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
        page.setDefaultTimeout(10000);
        await ctx.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);

        const botId = "travel";
        const create = chitti.dispatch("new", {
          type: "bot.create",
          id: botId,
          job: "Plan a weekend by rail.",
          apps: [],
        });
        assert(create.ok);
        await page.goto(`${base}/b/travel`);
        const input = page.locator(".fld textarea");
        await input.fill("split: Compare the morning trains | Find a return after 5");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        const line = page.locator(".live-line");
        await line.waitFor();
        const works = () => chitti.log.state().bots[botId]!.works ?? [];
        while (works().length < 2) await Bun.sleep(100);
        const [first, second] = works();
        await page.getByRole("button", { name: /: details$/ }).click();
        await page.getByRole("button", { name: /^Activity/ }).click();
        const steps = page.locator(".steps").last();
        await steps.locator(".hp").nth(1).waitFor();
        await page.screenshot({ path: join(out, `${prefix}-helpers.png`) });
        assert(await steps.evaluate((node) => node.getBoundingClientRect().right <= innerWidth + 1));
        await steps.locator(".hp").first().getByRole("button", { name: /^Stop/ }).click();
        while (works().some((work) => work.id === first!.id)) await Bun.sleep(100);
        assert.equal(works()[0]?.id, second!.id);
        chitti.log.append({
          type: "item.added",
          item: {
            kind: "card",
            answer: null,
            id: "choice",
            botId,
            at: Date.now(),
            waiter: { kind: "message", worker: second!.worker, workId: second!.id, revision: 0 },
            card: {
              type: "question",
              prompt: "Which station works for the return?",
              options: [
                { key: "A", label: "Central Station" },
                { key: "B", label: "Riverside" },
              ],
            },
          },
        });
        const question = page.locator("#request-choice");
        await question.locator(".cop").filter({ hasText: "Riverside" }).click();
        await page.locator(".cfold").getByText("Riverside").waitFor();
        await line.waitFor({ state: "detached", timeout: 17000 });
        assert.deepEqual(errors, []);
        console.log("ok", prefix, "two helpers under the working line, one stopped, a question answered");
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
