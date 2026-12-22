import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { toolFor } from "@chitti/core/cards.logic";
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
        page.on("pageerror", (e) => errors.push(e.message));
        page.setDefaultTimeout(10000);
        await ctx.addInitScript((value) => localStorage.setItem("chitti-theme", value), theme);

        const botId = "travel";
        const create = chitti.dispatch("travel", {
          type: "bot.create",
          id: botId,
          job: "Make travel plans",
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
              waiter: { kind: "tool", turnId: null, tool: toolFor(card) },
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
                [...document.querySelectorAll(".acard,.msg")].every(
                  (n) => n.getBoundingClientRect().right <= innerWidth + 2,
                ),
            ),
          );
        };
        const card = (id: string) => page.locator(`#request-${id}`);
        const reply = (id: string, text: string) => page.locator(`#reply-${id}`).getByText(text, { exact: true });
        const always = (id: string) =>
          page.locator(`#reply-${id}`).getByRole("button", { name: "Always allow this", exact: true });
        const rules = () => Object.values(chitti.log.state().rules).filter((rule) => rule.botId === botId);
        const action = (id: string, name: string) => card(id).getByRole("button", { name, exact: true });
        await shot("login");
        assert.equal(await card("grant").getByRole("button").count(), 2);
        await action("grant", "Use it").click();
        await reply("grant", "Yes").waitFor();
        assert.deepEqual(chitti.log.state().cards.grant?.close?.answer, { type: "login-permission", decision: "once" });
        assert.equal(chitti.log.state().loginAccess["travel:rail"], undefined);
        await shot("login-always");
        await always("grant").click();
        await always("grant").waitFor({ state: "detached" });
        assert.equal(chitti.log.state().loginAccess["travel:rail"], "allow");
        post("temporary", {
          type: "phone-access",
          plugin: "contacts",
          action: "look up a contact",
          reviewBeforeSend: true,
          execution: binding(120000),
        });
        await action("temporary", "Allow").waitFor();
        await shot("phone");
        await action("temporary", "Not now").click();
        await reply("temporary", "Not now").waitFor();
        assert.equal(await card("temporary").getByRole("button").count(), 0);
        assert.deepEqual(chitti.log.state().cards.temporary?.close?.answer, { type: "access", decision: "no" });
        post("signin", {
          type: "blocked",
          reason: `Take over and sign in to ${site.host}, then give the tab back.`,
          goal: "Check loyalty points.",
          screen: "tab",
          target: site.host,
        });
        await page.locator("#request-signin").getByText("then give the tab back").waitFor();
        await action("signin", "Take over").waitFor();
        await shot("signin");
        await action("signin", "Skip").click();
        await reply("signin", "Not now").waitFor();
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
        await card("review")
          .getByText(/waited too long to use/)
          .waitFor();
        assert(await action("review", "Send").isDisabled());
        await action("review", "Don't send").click();
        await reply("review", "Don't send it").waitFor();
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
        await card("forms").getByText("travel.example.test").waitFor();
        await card("forms").getByText("passport.pdf").waitFor();
        assert.equal(await card("forms").getByRole("button").count(), 2);
        await shot("forms");
        await action("forms", "Allow once").click();
        await reply("forms", "Submit it").waitFor();
        assert.deepEqual(chitti.log.state().cards.forms?.close?.answer, { type: "approve" });
        assert.deepEqual(rules(), []);
        const covered = await always("forms").evaluate((button) => {
          const box = button.getBoundingClientRect();
          const top = document.elementFromPoint(box.left + box.width / 2, box.bottom - 2);
          return !button.contains(top) && !top?.contains(button);
        });
        assert.equal(covered, false, "Always allow sits under the message field");
        await shot("forms-always");
        await always("forms").click();
        const sheet = page.getByRole("dialog");
        await sheet
          .getByText("travel can submit forms on travel.example.test without asking", { exact: true })
          .waitFor();
        await shot("forms-always-sheet");
        await sheet.getByRole("button", { name: "Save", exact: true }).click();
        await always("forms").waitFor({ state: "detached" });
        assert.deepEqual(
          rules().map(({ says, botId, kinds, where }) => ({
            says,
            botId,
            kinds,
            where,
          })),
          [
            {
              says: "does",
              botId,
              kinds: ["submit"],
              where: { type: "site", site: "https://travel.example.test" },
            },
          ],
        );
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
        await action("payment", "Allow once").click();
        await reply("payment", "Yes").waitFor();
        assert.equal(await always("payment").count(), 0);
        post("choice", {
          type: "question",
          prompt: "Return trip?",
          options: [
            { key: "A", label: "Monday" },
            { key: "B", label: "Tuesday" },
            { key: "C", label: "Wednesday" },
          ],
        });
        await card("choice").locator(".cop").filter({ hasText: "Tuesday" }).focus();
        await page.keyboard.press("Enter");
        await card("choice").getByText("Return trip?").waitFor();
        await page.waitForFunction(() => !document.querySelector("#request-choice .cop"));
        assert.deepEqual(chitti.log.state().cards.choice?.close?.answer, { type: "option", key: "B" });
        assert.deepEqual(errors, []);
        console.log(
          "ok",
          prefix,
          "login, phone access, sign-in, expiry, refusal, always allow after the yes, none for payments, question by keyboard",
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
