import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { createChitti } from "../../server/src/app.ts";
import { labComposio } from "../../server/src/connections/labComposio.ts";
import { FakeHarness } from "../../server/src/harness/fakeHarness.ts";
import { startHttp } from "../../server/src/http/server.ts";
import { trustLocal } from "../../server/src/http/whoIs.ts";
import { fakeOp, fakeToken } from "../../server/src/logins/fakeOp.ts";
import { passkeyStore } from "../../server/src/logins/passkeys.ts";
import { onePassword } from "../../server/src/logins/vault.ts";
import { seedLab } from "../../server/src/seed/lab.ts";

const out = resolve(".agents/reports/bot-access");
mkdirSync(out, { recursive: true });
mkdirSync(".chitti-dev", { recursive: true });
const home = mkdtempSync(resolve(".chitti-dev/access-"));
const sharedSkills = join(home, "skills");
mkdirSync(join(sharedSkills, "course-check"), { recursive: true });
writeFileSync(
  join(sharedSkills, "course-check", "SKILL.md"),
  "---\nname: course-check\ndescription: Read course updates.\n---\nCheck dates.",
);
const app = createChitti({
  home,
  sharedSkills,
  toolsBaseUrl: "http://127.0.0.1:1",
  harnesses: { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) },
  accounts: labComposio(),
  watchGmail: false,
  logins: {
    source: onePassword(
      fakeToken(),
      fakeOp(
        ["school", "library"].map((id) => ({
          id,
          title: id,
          url: `https://${id}.example.com`,
          username: "student",
          password: crypto.randomUUID(),
        })),
      ).command,
    ),
    passkeys: passkeyStore(join(home, "passkeys.enc"), async () => Buffer.alloc(32, 7)),
  },
});
seedLab(app.log);
app.browsers.diagnostics.record("school", {
  at: Date.now(),
  phase: "recovery",
  outcome: "blocked-after-write",
  durationMs: 320,
});
app.log.append({
  type: "device.registered",
  device: {
    id: "fake-phone",
    name: "Lab Pixel",
    platform: "android",
    plugins: ["notifications"],
    at: Date.now(),
    pushToken: null,
  },
});
app.log.append({ type: "rule.set", app: "site:example.com", group: "read", action: "never" });
app.log.append({ type: "plugin.set", plugin: "handoff", on: true });
const server = startHttp({
  port: 0,
  host: "127.0.0.1",
  webDist: resolve("apps/web/dist"),
  version: "access-test",
  chitti: app,
  whoIs: trustLocal,
});
const base = `http://127.0.0.1:${server.port}`;
const browser = await chromium.launch({ channel: "chrome", headless: true });
const before = app.log.state();
const school = () => app.log.state().bots.school!.bot;
const errors: string[] = [];
try {
  for (const width of [390, 1440])
    for (const theme of ["light", "dark"] as const) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 900 },
        colorScheme: theme,
      });
      const page = await context.newPage();
      page.on("pageerror", (e) => errors.push(e.message));
      page.setDefaultTimeout(5000);
      await context.addInitScript((t) => localStorage.setItem("chitti-theme", t), theme);
      if (process.argv.includes("--critly")) {
        for (const id of ["inbox", "school"]) {
          await page.goto(`${base}/b/${id}`);
          await page.getByRole("button", { name: `${id}: details`, exact: true }).waitFor();
          await page.waitForTimeout(400);
          await page.screenshot({ path: join(out, `${width}-${theme}-${id}-chat.png`) });
        }
      } else await page.goto(`${base}/b/school`);
      await page.getByRole("button", { name: "school: details", exact: true }).click();
      const pane = page.getByRole("complementary", { name: "school details" });
      const button = (name: string | RegExp) => pane.getByRole("button", { name, exact: typeof name === "string" });
      const shot = async (label: string) => {
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(250);
        assert.ok(await pane.evaluate((p) => p.scrollWidth <= p.clientWidth + 1), `Overflow in ${label}`);
        await page.screenshot({ path: join(out, `${width}-${theme}-${label}.png`) });
      };
      await button(/^Accounts .*assigned/).waitFor();
      if (width === 1440 && theme === "dark") {
        await button(/^What it's for/).click();
        const about = pane.getByLabel("What it's for", { exact: true });
        await about.fill("Follow my courses and ask before submitting work.");
        await about.press("Enter");
        await button(/^What it's for: Follow my courses/).waitFor();
        assert.equal(school().about, "Follow my courses and ask before submitting work.");
      }
      await shot("details");
      await button("Chrome recovery history").click();
      await pane.getByText(/Do not submit again/).waitFor();
      await pane.getByText("recovery · blocked after write").scrollIntoViewIfNeeded();
      await shot("chrome-history");
      await button("Chrome recovery history").click();
      await page.route("**/api/browsers/school/diagnostics", (route) => route.fulfill({ status: 403 }), { times: 1 });
      await button("Chrome recovery history").click();
      await pane.getByText(/Open Chitti over Tailscale/).waitFor();
      assert.equal(await pane.getByText(/Do not submit again/).count(), 0);
      await button("Chrome recovery history").click();
      await button(/^Memory/).click();
      await button(/^Memory sources/).click();
      await button("inbox Off").click();
      await pane.getByText(/school can read all of inbox’s past and future facts/).waitFor();
      await button("Allow reading").evaluate((b) => b.scrollIntoView({ block: "center" }));
      await shot("memory-grant");
      await button("Cancel").click();
      assert.deepEqual(school().memoryFrom ?? [], []);
      await button("inbox Off").click();
      await button("Allow reading").click();
      await button("inbox Reading").waitFor();
      assert.deepEqual(school().memoryFrom, ["inbox"]);
      const inboxPage = await context.newPage();
      inboxPage.on("pageerror", (e) => errors.push(e.message));
      inboxPage.setDefaultTimeout(5000);
      await inboxPage.goto(`${base}/b/inbox`);
      await inboxPage.getByRole("button", { name: "inbox: details", exact: true }).click();
      const inbox = inboxPage.getByRole("complementary", { name: "inbox details" });
      await inbox.getByRole("button", { name: /^Memory/ }).click();
      await inbox.getByText("school can also read inbox’s facts.").waitFor();
      await button("inbox Reading").click();
      await pane.getByText(/school will lose access to inbox’s facts/).waitFor();
      await button("Stop reading").evaluate((b) => b.scrollIntoView({ block: "center" }));
      await shot("memory-revoke");
      assert.deepEqual(school().memoryFrom, ["inbox"]);
      await button("Stop reading").click();
      await button("inbox Off").waitFor();
      await inbox.getByText("No other bot can read inbox’s facts.").waitFor();
      await inboxPage.close();
      assert.deepEqual(school().memoryFrom, []);
      assert.deepEqual(app.log.state().bots.inbox!.bot, before.bots.inbox!.bot);
      await button(/^Memory/)
        .first()
        .click();
      await button(/^Accounts/).click();
      await button(/^Gmail · school/).click();
      await pane.getByText(/stop watching.*WebAssign mail/).waitFor();
      await pane
        .locator(".access-item")
        .filter({ has: page.getByRole("button", { name: "Remove access", exact: true }) })
        .evaluate((row) => row.scrollIntoView({ block: "center" }));
      await shot("remove");
      assert.deepEqual(school().apps, before.bots.school!.bot.apps);
      const run = width === 1440 && theme === "dark";
      if (run) {
        await button("Remove access").click();
        await button("Save assignment").waitFor();
        assert.deepEqual(school().apps, ["drive", "moodle", "gmail/personal"]);
        await button("Save assignment").click();
        await button("Remove access").waitFor();
        assert.deepEqual(school().apps, ["drive", "moodle", "gmail/personal", "gmail/school"]);
      }
      await button(/^Plugins/).click();
      await button(/^T3 Code/).click();
      await pane.getByText("Off for all bots").first().waitFor();
      await button("Save assignment").scrollIntoViewIfNeeded();
      await shot("plugin");
      if (run) {
        await button("Save assignment").click();
        await button("Remove access").waitFor();
        assert.ok(school().apps.includes("plugin.t3"));
        await button("Remove access").click();
        await button("Save assignment").waitFor();
        assert.ok(!school().apps.includes("plugin.t3"));
      }
      await button(/^Phone/).click();
      await button(/^Notifications/).click();
      if (run) {
        await button("Give access").click();
        await button("Remove access").waitFor();
        assert.ok(school().apps.includes("phone.notifications"));
        await button("Remove access").click();
        await button("Give access").waitFor();
        assert.ok(!school().apps.includes("phone.notifications"));
      }
      await button(/^Logins/).click();
      await pane.getByRole("searchbox").fill("school");
      await button(/^school.example.com/).click();
      const login = pane.getByRole("radiogroup", { name: /Saved login/ });
      await login.scrollIntoViewIfNeeded();
      await pane.getByText("Sign-in off for example.com").waitFor();
      await shot("login");
      if (run) {
        for (const value of ["Allow", "Ask", "Never"]) {
          const radio = login.getByRole("radio", { name: value });
          await radio.click();
          await login.getByRole("radio", { name: value, checked: true }).waitFor();
          assert.equal(app.log.state().rules["school:login:school:read"], value.toLowerCase());
        }
        await button(/^Logins/).click();
        await button(/^Memory/).click();
        await pane.getByLabel("New fact").fill("Review course updates Fridays.");
        await button("Add fact").click();
        await button("Pin Review course updates Fridays.").click();
        await pane.getByRole("button", { name: "Pin Review course updates Fridays.", pressed: true }).waitFor();
        assert.ok(
          Object.values(app.log.state().facts).some(
            (f) => f.scope === "school" && f.pinned && f.text === "Review course updates Fridays.",
          ),
        );
        await shot("memory");
        await button(/^Memory/)
          .first()
          .click();
        await pane.getByLabel("Instructions", { exact: true }).fill("Check the course calendar first.");
        await button("Save instructions").click();
        await pane.getByRole("status").filter({ hasText: "Saved" }).waitFor();
        assert.equal(school().instructions, "Check the course calendar first.");
        await pane.getByRole("button", { name: "Add skills", expanded: false }).click();
        await button(/course-check/).click();
        await pane.getByRole("button", { name: /course-check/, pressed: true }).waitFor();
        assert.deepEqual(school().skills, ["course-check"]);
        assert.deepEqual(school().apps, ["drive", "moodle", "gmail/personal", "gmail/school"]);
        assert.deepEqual(app.log.state().plugins, before.plugins);
        assert.deepEqual(app.log.state().rules, { ...before.rules, "school:login:school:read": "never" });
        assert.deepEqual(app.log.state().bots.inbox!.bot, before.bots.inbox!.bot);
        console.log(
          "ok account scope, plugin, phone, login rules, memory, instructions, skills and unchanged global settings",
        );
      }
      await context.close();
      console.log("ok", width, theme);
    }
  assert.deepEqual(errors, []);
  if (process.argv.includes("--critly")) {
    const check = Bun.spawn(["bunx", "@kausthubh/critly", "check", `${base}/b/school`, `${base}/b/inbox`, `${base}/`], {
      stdout: "inherit",
      stderr: "inherit",
    });
    const checked = await check.exited;
    const taste = Bun.spawn(["bunx", "@kausthubh/critly", "taste", `${base}/b/school`, "--out", join(out, "taste")], {
      stdout: "inherit",
      stderr: "inherit",
    });
    assert.equal(await taste.exited, 0);
    assert.equal(checked, 0);
  }
} finally {
  await browser.close();
  server.stop(true);
  await app.close();
  rmSync(home, { recursive: true, force: true });
}
