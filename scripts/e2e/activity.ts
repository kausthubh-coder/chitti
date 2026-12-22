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
          about: "Plan a weekend by rail.",
          apps: [],
        });
        assert(create.ok);
        await page.goto(`${base}/b/travel`);
        const input = page.locator(".comp textarea");
        await input.fill("split: Compare the morning trains | Find a return after 5");
        await page.getByRole("button", { name: "Send", exact: true }).click();
        const toggle = page.getByRole("button", { name: /^Activity/ });
        const openProfile = async () => {
          if (!(await toggle.isVisible())) await page.getByRole("button", { name: /: details$/ }).click();
        };
        await openProfile();
        await page.locator('button[title*="2 helpers working"]').waitFor();
        const work = chitti.log.state().bots[botId]!.works![1]!;
        chitti.log.append({
          type: "item.added",
          item: {
            kind: "card",
            answer: null,
            id: "choice",
            botId,
            at: Date.now(),
            waiter: { kind: "message", worker: work.worker, workId: work.id, revision: 0 },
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
        await toggle.filter({ hasText: "1 waiting for you" }).click();
        const panel = page.getByRole("dialog", { name: /Activity for/ });

        await panel.getByRole("button", { name: /Which station/ }).waitFor();
        assert.equal(await panel.locator("details").count(), 2);
        const first = panel.locator("details").first();
        await first.locator("summary").click();
        await first.getByRole("button", { name: "Stop Sol", exact: true }).click();
        await page.screenshot({ path: join(out, `${prefix}-helpers.png`) });
        assert(
          await panel.evaluate(
            (node) => node.scrollWidth <= node.clientWidth + 1 && node.getBoundingClientRect().right <= innerWidth + 1,
          ),
        );
        await first.getByRole("button", { name: "Stop this assignment" }).click();
        await panel.getByText(/Sol · Stopped/).waitFor();
        await panel.getByRole("button", { name: /Which station/ }).click();
        await panel.waitFor({ state: "detached" });
        const q = page.locator("#request-choice .card");
        await q.waitFor();
        await page.waitForFunction(() => document.activeElement === document.querySelector("#request-choice .card"));
        await q.getByRole("button", { name: /Riverside/ }).click();
        await q.waitFor({ state: "detached" });
        await openProfile();
        await page
          .locator(".bp-actions button[aria-haspopup=dialog]:not([title])")
          .waitFor({ timeout: 17000 })
          .catch(async (error) => {
            const snapshot = chitti.log.state().bots[botId]!;
            console.log(
              "HELPER",
              JSON.stringify({
                label: await toggle.textContent(),
                running: snapshot.works,
                history: snapshot.recentWork,
                reports: snapshot.reports,
                queue: snapshot.queue,
                turn: snapshot.turn,
                last: snapshot.items.slice(-4),
                errors,
              }).slice(0, 2400),
            );
            await page.screenshot({ path: join(out, `${prefix}-failure.png`) });
            throw error;
          });
        await toggle.click();
        await panel.getByText(/Sol 2 · Finished/).waitFor();
        await panel.getByText(/Answered ·/).waitFor();
        const last = panel.locator("details").first();
        await last.locator("summary").click();
        await last.getByText("Helper report", { exact: true }).waitFor();
        await page.screenshot({ path: join(out, `${prefix}-history.png`) });
        await page.keyboard.press("Escape");
        await panel.waitFor({ state: "detached" });
        assert(await toggle.evaluate((n) => document.activeElement === n));
        assert.deepEqual(errors, []);
        console.log(
          "ok",
          prefix,
          "two assignments, scoped stop, surviving prompt, jump to choice, report, history, focus",
        );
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
