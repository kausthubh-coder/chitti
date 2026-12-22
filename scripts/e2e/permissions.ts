import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Card } from "@chitti/core/protocol";
import { chromium, firefox } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { seedLab } from "../../apps/server/src/seed/lab.ts";

const out = resolve(".agents/reports/grok-runtime/permissions");
mkdirSync(out, { recursive: true });
const engine = process.argv[2] === "firefox" ? "firefox" : "chrome";
const browser = await (engine === "chrome"
  ? chromium.launch({ channel: "chrome", headless: true })
  : firefox.launch({ headless: true }));
try {
  for (const theme of ["light", "dark"] as const)
    for (const width of [390, 1440]) {
      const prefix = `${engine}-${theme}-${width}`;
      const home = mkdtempSync(join(tmpdir(), "chitti-permissions-"));
      const reservation = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
      const port = reservation.port;
      const chitti = createChitti({
        home,
        toolsBaseUrl: `http://127.0.0.1:${port}`,
        harnesses: { codex: new FakeHarness("codex", 12, 45), claude: new FakeHarness("claude", 12) },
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
        const leaveProfile = async () => {
          await page.keyboard.press("Escape");
          await page.locator(".activity-sheet").waitFor({ state: "detached" });
          await page.keyboard.press("Escape");
          await page.locator(".bot-profile").waitFor({ state: "detached" });
        };
        page.on("pageerror", (e) => errors.push(e.message));
        page.setDefaultTimeout(10000);
        await ctx.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);

        const botId = "travel";
        const create = chitti.dispatch("travel", {
          type: "bot.create",
          id: botId,
          about: "Make travel plans",
          apps: [],
        });
        assert(create.ok);
        const post = (id: string, card: Card) =>
          chitti.log.append({
            type: "item.added",
            item: {
              kind: "card",
              answer: null,
              id,
              botId,
              at: Date.now(),
              waiter: { kind: "tool", turnId: null, tool: card.type.startsWith("login") ? "sign_in" : "approval" },
              card,
            },
          });
        const binding = (duration: number) => ({ digest: "0".repeat(64), expiresAt: Date.now() + duration });
        const site = { host: "travel.example.test", site: "Rail rewards" };
        const login = {
          ...site,
          type: "login-permission" as const,
          itemId: "rail",
          owner: "research",
          reason: "Look up your points balance before booking.",
        };
        post("grant", { ...login, execution: binding(120000) });
        await page.goto(`${base}/b/${botId}`);
        const shot = async (name: string) => {
          await page.screenshot({ path: join(out, `${prefix}-${name}.png`) });
          assert(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth <= innerWidth + 1 &&
                [...document.querySelectorAll(".permission-actions,.review-scope")].every(
                  (n) => n.getBoundingClientRect().right <= innerWidth + 2,
                ),
            ),
          );
        };
        const grant = page.locator("#request-grant .card");
        const action = (id: string, name: string) =>
          page.locator(`#request-${id}`).getByRole("button", { name, exact: true });
        await action("grant", "Always").click();
        await grant.getByText(/Change this anytime/).waitFor();
        assert.equal(chitti.log.state().cards.grant?.status, "open");
        await shot("permanent");
        await action("grant", "Back").click();
        await shot("login");
        await action("grant", "Once").click();
        await grant.waitFor({ state: "detached" });
        assert.deepEqual(chitti.log.state().cards.grant?.close?.answer, { type: "login-permission", decision: "once" });
        assert.equal(chitti.log.state().rules["travel:login:rail:read"], undefined);
        post("again", { ...login, execution: binding(120000) });
        await action("again", "Always").click();
        await action("again", "Always allow").click();
        await page.locator("#request-again .card").waitFor({ state: "detached" });
        assert.deepEqual(chitti.log.state().cards.again?.close?.answer, {
          type: "login-permission",
          decision: "always",
        });
        await page.getByRole("button", { name: /: details$/ }).click();
        await page.getByRole("button", { name: /^Activity/ }).click();
        await page.getByText(/no saved grant/).waitFor();
        chitti.log.append({ type: "rule.set", botId, app: "login:rail", group: "read", action: "allow" });
        await page.getByText(/permission saved/).waitFor();
        chitti.log.append({ type: "rule.set", botId, app: "login:rail", group: "read", action: "never" });
        await page.getByText(/no saved grant/).waitFor();
        await leaveProfile();
        post("temporary", {
          type: "phone-access",
          plugin: "contacts",
          action: "look up a contact",
          reviewBeforeSend: true,
          execution: binding(120000),
        });
        await action("temporary", "10 min").waitFor();
        await shot("temporary");
        await action("temporary", "No").click();
        await page.locator("#request-temporary .card").waitFor({ state: "detached" });
        assert.deepEqual(chitti.log.state().cards.temporary?.close?.answer, { type: "access", decision: "no" });
        post("signin", {
          type: "blocked",
          signIn: true,
          reason: `Take over and sign in to ${site.host}, then give the tab back.`,
          goal: "Check loyalty points.",
          screen: "tab",
          target: site.host,
        });
        await page.locator("#request-signin").getByText("Sign in needed").waitFor();
        await action("signin", "Take over").waitFor();
        await shot("signin");
        await action("signin", "Not now").click();
        await page.locator("#request-signin .card").waitFor({ state: "detached" });
        assert.deepEqual(chitti.log.state().cards.signin?.close?.answer, { type: "dismissed" });
        post("review", {
          type: "approval",
          action: "send",
          title: "Email the itinerary to Rowan?",
          rows: [["Account", "Travel desk"]],
          about: {
            kind: "email",
            email: {
              from: "desk@example.test",
              to: ["rowan@example.test"],
              cc: [],
              subject: "Lake trip",
              body: "The train leaves at 10.",
            },
          },
          confirm: "Send",
          decline: "Skip",
          execution: binding(1400),
        });
        await action("review", "Send").waitFor();
        assert(await action("review", "Send").isEnabled());
        await shot("review");
        assert.equal(await action("review", "Always").count(), 0);
        await action("review", "Expired").waitFor();
        assert(await action("review", "Expired").isDisabled());
        await action("review", "Skip").click();
        await page.locator("#request-review .card").waitFor({ state: "detached" });
        post("forms", {
          type: "approval",
          action: "submit",
          origin: { type: "chat" },
          title: "Save the Lake trip booking form?",
          rows: [["Traveller", "Rowan"]],
          site: "https://travel.example.test",
          file: { name: "passport.pdf", size: 184_320 },
          confirm: "Allow once",
          decline: "Deny",
          execution: binding(120000),
        });
        await action("forms", "Take over").waitFor();
        await page.locator("#request-forms").getByText("travel.example.test").waitFor();
        await page.locator("#request-forms").getByText("passport.pdf").waitFor();
        await action("forms", "Always allow").click();
        await page
          .locator("#request-forms")
          .getByText(/can submit forms on travel.example.test without asking. Payments still ask/)
          .waitFor();
        assert.equal(chitti.log.state().cards.forms?.status, "open");
        assert.equal(chitti.log.state().bots[botId]?.grants?.length ?? 0, 0);
        const covered = await action("forms", "Always allow").evaluate((button) => {
          const box = button.getBoundingClientRect();
          const top = document.elementFromPoint(box.left + box.width / 2, box.bottom - 2);
          return !button.contains(top) && !top?.contains(button);
        });
        assert.equal(covered, false, "Always allow sits under the composer or the review pill");
        await shot("forms-always");
        await action("forms", "Back").click();
        await shot("forms");
        await action("forms", "Always allow").click();
        await action("forms", "Always allow").click();
        await page.locator("#request-forms .card").waitFor({ state: "detached" });
        assert.deepEqual(chitti.log.state().cards.forms?.close?.answer, { type: "approve", always: true });
        assert.deepEqual(
          chitti.log.state().bots[botId]?.grants?.map(({ site, action }) => ({ site, action })),
          [{ site: "https://travel.example.test", action: "submit" }],
        );
        await page.getByRole("button", { name: /: details$/ }).click();
        await page.getByRole("button", { name: /^Activity/ }).click();
        await page.getByText(/always allowed from now on/).waitFor();
        await leaveProfile();
        post("payment", {
          type: "approval",
          action: "pay",
          origin: { type: "chat" },
          title: "Pay $42 for the Lake trip?",
          rows: [["Total", "$42.00"]],
          site: "https://travel.example.test",
          confirm: "Allow once",
          decline: "Deny",
          execution: binding(120000),
        });
        await action("payment", "Deny").waitFor();
        assert.equal(await action("payment", "Always allow").count(), 0);
        await action("payment", "Deny").click();
        await page.locator("#request-payment .card").waitFor({ state: "detached" });
        post("choice", {
          type: "question",
          prompt: "Return trip?",
          options: [
            { key: "A", label: "Monday" },
            { key: "B", label: "Tuesday" },
            { key: "C", label: "Wednesday" },
          ],
        });
        const options = page.locator("#request-choice .opt");
        await options.first().focus();
        await page.keyboard.press("End");
        assert(await options.last().evaluate((n) => n === document.activeElement));
        await page.keyboard.press("ArrowUp");
        await page.keyboard.press("Enter");
        await page.locator("#request-choice .card").waitFor({ state: "detached" });
        assert.deepEqual(chitti.log.state().cards.choice?.close?.answer, { type: "option", key: "B" });
        assert.deepEqual(errors, []);
        console.log(
          "ok",
          prefix,
          "login, temporary, persistent, explicit confirmation, saved rule vs selected, expiry, refusal, always allow for forms, question navigation",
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
