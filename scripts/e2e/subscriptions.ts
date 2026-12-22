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
  assert(app.dispatch("create", { type: "bot.create", id: "infra", about: "", apps: [] }).ok);
  await app.runner.refreshLimits();
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(8000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${base}/usage`);
  const logins = page.getByRole("region", { name: /Used in this order/ });
  const names = () => logins.locator(".login b:not(.track b)").allTextContents();
  const row = (name: string) => logins.locator(".login").filter({ hasText: name });
  await row("1. Claude").getByText("Claude Max · kausthubh@example.test").waitFor();
  await row("2. Codex")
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
    await page.locator(".settings-nav").waitFor();
    await page.waitForTimeout(250);
  };
  await shoot("list");

  await page.getByRole("button", { name: "Sign in to another Claude" }).click();
  const added = row("3. Claude 2");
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
  console.log("ok   added a login by signing in, and the code is not in the event log");

  await added.getByRole("button", { name: "3. Claude 2" }).click();
  await added.getByRole("button", { name: "Move up" }).click();
  await row("2. Claude 2").waitFor();
  assert.deepEqual(await names(), ["1. Claude", "2. Claude 2", "3. Codex"]);
  await page.reload();
  await row("2. Claude 2").waitFor();
  console.log("ok   moved it up, and the order survived a reload");

  await row("2. Claude 2").getByRole("button", { name: "2. Claude 2" }).click();
  await page.getByLabel("Name for Claude 2").fill("School");
  await page.getByRole("button", { name: "Rename" }).click();
  await row("2. School").waitFor();
  console.log("ok   renamed it");

  await row("2. School").getByRole("button", { name: "Remove" }).click();
  await row("2. School").getByRole("button", { name: "Remove" }).click();
  await row("2. Codex").waitFor();
  assert.deepEqual(await names(), ["1. Claude", "2. Codex"]);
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
