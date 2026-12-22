import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ThreadDetail } from "@chitti/core/protocol";
import { chromium, firefox, type Page } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { seedLab } from "../../apps/server/src/seed/lab.ts";

export const PUBLIC_ORIGIN = "https://backup.example.test";

type Fixture = {
  chitti: ReturnType<typeof createChitti>;
  home: string;
  page: Page;
  base: string;
  shot: (name: string) => Promise<void>;
  touch: boolean;
};

export async function checkChat(
  suite: string,
  run: (fixture: Fixture) => Promise<void>,
  options: {
    empty?: boolean;
    sampleThreads?: Record<string, ThreadDetail>;
    with?: (home: string) => Partial<Parameters<typeof createChitti>[0]>;
  } = {},
) {
  const out = resolve(".agents/reports/grok-runtime", suite);
  mkdirSync(out, { recursive: true });
  const engine = process.argv[2] === "firefox" ? "firefox" : "chrome";
  const browser = await (engine === "chrome"
    ? chromium.launch({ channel: "chrome", headless: true })
    : firefox.launch({ headless: true }));
  try {
    for (const theme of ["light", "dark"] as const)
      for (const width of [390, 1440]) {
        const touch = width === 390;
        const prefix = `${engine}-${theme}-${width}`;
        const home = mkdtempSync(join(tmpdir(), `chitti-${suite}-`));
        const reservation = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
        const port = reservation.port;
        const base = `http://127.0.0.1:${port}`;
        const chitti = createChitti({
          home,
          toolsBaseUrl: base,
          harnesses: { codex: new FakeHarness("codex", 10, 40), claude: new FakeHarness("claude", 10) },
          sharedSkills: join(home, "skills"),
          sampleThreads: options.sampleThreads,
          ...options.with?.(home),
        });
        if (!options.empty) seedLab(chitti.log);
        reservation.stop();
        const server = startHttp({
          port,
          host: "127.0.0.1",
          webDist: resolve("apps/web/dist"),
          version: "test",
          chitti,
          whoIs: trustLocal,
          publicOrigin: PUBLIC_ORIGIN,
        });
        const ctx = await browser.newContext({
          viewport: { width, height: touch ? 844 : 900 },
          hasTouch: touch,
          colorScheme: theme,
        });
        const errors: string[] = [];
        const page = await ctx.newPage();
        page.on("pageerror", (e) => errors.push(e.message));
        page.setDefaultTimeout(8500);
        await ctx.addInitScript((value) => {
          if (window === window.top) localStorage.setItem("chitti-theme", value);
        }, theme);
        const shot = async (name: string) => {
          await page.screenshot({ path: join(out, `${prefix}-${name}.png`), animations: "disabled" });
          assert(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth <= innerWidth + 1 &&
                [
                  ...document.querySelectorAll(
                    ".dyn-review,.exchange-sheet[open],.md-codebar,.copy-manual,.t3card,.threadview,.kpage,.ksheet",
                  ),
                ].every((node) => {
                  const r = node.getBoundingClientRect();
                  return r.width === 0 || (r.left >= -2 && r.right <= innerWidth + 2);
                }),
            ),
            `Overflow at ${prefix} ${name}`,
          );
        };
        try {
          await run({ page, chitti, home, base, shot, touch });
          assert.deepEqual(errors, []);
          console.log("ok", suite, prefix);
        } catch (error) {
          console.error(suite, prefix, errors, ((await page.locator("body").textContent()) ?? "").slice(-1100));
          await page.screenshot({ path: join(out, `${prefix}-failure.png`) });
          throw error;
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
}
