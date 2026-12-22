import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";

const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
const port = probe.port!;
await probe.stop();
const base = `http://127.0.0.1:${port}`;
const home = mkdtempSync(join(tmpdir(), "chitti-subscription-stop-"));
const harnesses = { claude: new FakeHarness("claude", 5), codex: new FakeHarness("codex", 5) };
const app = createChitti({ home, toolsBaseUrl: base, harnesses });
const server = startHttp({
  chitti: app,
  host: "127.0.0.1",
  port,
  version: "test",
  whoIs: trustLocal,
  webDist: resolve("apps/web/dist"),
});
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  assert(app.dispatch("create", { type: "bot.create", id: "infra", job: "", apps: [] }).ok);
  const now = Date.now();
  for (const harness of Object.values(harnesses)) {
    harness.limitsValue = { harness: harness.name, at: now, blocked: true, windows: [], resetsAt: now + 60_000 };
  }
  await app.runner.refreshLimits();
  const page = await browser.newPage();
  await page.goto(`${base}/b/infra`);
  const composer = page.getByLabel("Message infra");
  await composer.fill("Check the server");
  await composer.press("Enter");
  await page.locator(".mrow:not(.me) .msg").filter({ hasText: "I'll be back around" }).waitFor();
  const bot = () => app.log.state().bots.infra!;
  assert.equal(bot().turn, null);
  assert.equal(bot().queue?.length, 1);
  await page.locator("button.live-line").click();
  const stop = page.locator(".steps .ac").getByRole("button", { name: "Stop", exact: true });
  await stop.click({ timeout: 3000 });
  await stop.waitFor({ state: "hidden" });
  assert.equal(bot().queue, undefined);
  assert.deepEqual([harnesses.claude.heard, harnesses.codex.heard], [[], []]);
  console.log("Stop cleared the waiting message without starting a turn.");
} finally {
  await browser.close();
  server.stop(true);
  await app.close();
  rmSync(home, { recursive: true, force: true });
}
