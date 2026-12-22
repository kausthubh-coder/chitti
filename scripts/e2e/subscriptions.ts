import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Subscription } from "@chitti/core/protocol";
import { chromium } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";

const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
const port = probe.port!;
await probe.stop();
const base = `http://127.0.0.1:${port}`;
const home = mkdtempSync(join(tmpdir(), "chitti-subscriptions-"));
const shots = resolve(".agents/reports/subscriptions");
mkdirSync(shots, { recursive: true });
const hour = 3_600_000;
const now = Date.now();
const window = (id: string, label: string, usedPercent: number, inHours: number) => ({
  id,
  label,
  usedPercent,
  resetsAt: now + inHours * hour,
});
const openLogin = ({ id, harness }: Subscription) => {
  const login = new FakeHarness(harness, 5);
  login.accountValue =
    id === "claude"
      ? { signedIn: true, name: "kausthubh@example.test", plan: "Claude Max" }
      : id === "codex"
        ? { signedIn: true, name: "friend@example.test", plan: "prolite" }
        : { signedIn: false, name: null, plan: null };
  if (id === "claude")
    login.limitsValue = {
      harness,
      at: now,
      blocked: false,
      windows: [window("five_hour", "5-hour", 42, 2), window("seven_day", "weekly", 82, 20)],
    };
  if (id === "codex")
    login.limitsValue = { harness, at: now, blocked: true, windows: [window("primary", "weekly", 100, 100)] };
  return login;
};
const app = createChitti({ home, toolsBaseUrl: base, harnesses: {}, openHarness: openLogin });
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
  await app.runner.refreshLimits();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/usage`);
  const plan = (name: string) => page.getByRole("region", { name, exact: true });
  const names = () =>
    page.locator(".plans > section").evaluateAll((cards) => cards.map((card) => card.getAttribute("aria-label")));
  const ordered = async (want: string[]) => {
    for (const end = Date.now() + 4000; ; ) {
      const now = await names();
      if (now.join() === want.join()) return;
      if (Date.now() > end) assert.deepEqual(now, want);
      await page.waitForTimeout(50);
    }
  };
  await plan("Claude").getByText("Claude Max · kausthubh@example.test").waitFor();
  await plan("Codex")
    .getByText(/^Out until /)
    .waitFor();
  const shoot = async (name: string) => {
    for (const [width, height] of [
      [1440, 1000],
      [390, 844],
    ] as const)
      for (const theme of ["light", "dark"] as const) {
        await page.setViewportSize({ width, height });
        await page.evaluate((next) => {
          document.documentElement.dataset.theme = next;
        }, theme);
        await page.waitForTimeout(250);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        assert(wide <= 0, `${name} overflows by ${wide}px at ${width}`);
        await page.screenshot({ path: join(shots, `${name}-${width}-${theme}.png`) });
      }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.evaluate(() => {
      document.documentElement.dataset.theme = "light";
    });
    await page.getByRole("navigation", { name: "Settings" }).waitFor();
    await page.waitForTimeout(250);
  };
  await shoot("list");

  await page.getByRole("button", { name: "Add a plan" }).click();
  await page.getByRole("button", { name: "Sign in: Claude", exact: true }).click();
  const added = plan("Claude 2");
  await added.getByText("Signing in").waitFor();
  assert.equal(
    await added.getByRole("link", { name: "Open Claude's page" }).getAttribute("href"),
    "https://example.test/sign-in",
  );
  await shoot("sign-in");
  await added.getByLabel("Code from Claude").fill("the-pasted-code");
  await added.getByRole("button", { name: "Finish" }).click();
  await added.getByText("Signing in").waitFor({ state: "hidden" });
  assert.equal(await added.getByText("Signed out").count(), 0);
  assert(!JSON.stringify(app.log.since(0)).includes("the-pasted-code"));
  console.log("ok   added a plan by signing in, and the code is not in the event log");

  const grip = added.getByRole("button", { name: /^Move Claude 2/ });
  await grip.press("ArrowUp");
  await ordered(["Claude", "Claude 2", "Codex"]);
  await page.reload();
  await ordered(["Claude", "Claude 2", "Codex"]);
  const from = (await grip.boundingBox())!;
  const top = (await plan("Claude").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, top.y + 4, { steps: 6 });
  await page.mouse.up();
  await ordered(["Claude 2", "Claude", "Codex"]);
  console.log("ok   moved it up with the keys and by dragging, and the order survived a reload");

  await added.locator(".planname").click();
  await added.getByRole("button", { name: "Remove this plan" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
  await ordered(["Claude", "Codex"]);
  console.log("ok   removed it");
  assert.deepEqual(errors, []);
} catch (error) {
  await browser
    .contexts()[0]
    ?.pages()[0]
    ?.screenshot({ path: join(shots, "failed.png") });
  throw error;
} finally {
  await browser.close();
  server.stop(true);
  await app.close();
  rmSync(home, { recursive: true, force: true });
}
