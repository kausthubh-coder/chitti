import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { toolFor } from "@chitti/core/cards.logic";
import type { Card, ChatItem } from "@chitti/core/protocol";
import { chromium, firefox } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { seedLab } from "../../apps/server/src/seed/lab.ts";

const out = resolve(".agents/reports/grok-runtime/coworker-chat");
mkdirSync(out, { recursive: true });
const engine = process.argv[2] === "firefox" ? "firefox" : "chrome";
const browser = await (engine === "chrome"
  ? chromium.launch({ channel: "chrome", headless: true })
  : firefox.launch({ headless: true }));
try {
  for (const theme of ["light", "dark"] as const)
    for (const width of [390, 1440]) {
      const prefix = `${engine}-${theme}-${width}`;
      const home = mkdtempSync(join(tmpdir(), "chitti-coworker-"));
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
        const shot = async (name: string) => {
          await page.waitForTimeout(250);
          await page.screenshot({ path: join(out, `${prefix}-${name}.png`) });
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
        };
        const letter = Array.from({ length: 90 }, (_, i) => ["robots", "firmware", "teams", "sensors"][i % 4]).join(
          " ",
        );
        const hour = 3_600_000;
        const add = (item: object) =>
          chitti.log.append({ type: "item.added", item: { botId, ...item } as unknown as ChatItem });
        const reply = (id: string) => page.locator(`#reply-${id}`);
        const say = (id: string, text: string, at: number) => add({ kind: "bot", id, at, text, harness: "claude" });
        const now = Date.now();
        const day = now - 26 * hour;
        add({ kind: "user", id: "u0", at: day, text: "Help me apply to internships" });
        add({
          kind: "steps",
          id: "s0",
          at: day + 60_000,
          open: false,
          steps: [{ kind: "browse", title: "Read a job page" }],
        });
        say("b0", "Two came up. I wrote a letter for Bosch.", day + 700_000);
        add({
          kind: "card",
          id: "old-letter",
          at: day + 710_000,
          answer: { type: "option", key: "A" },
          card: {
            type: "question",
            prompt: `Send this letter to Bosch? "${letter}"`,
            options: [
              { key: "A", label: "Send it as written" },
              { key: "B", label: "Change it" },
            ],
          },
        });
        const submit = {
          type: "approval",
          action: "submit",
          origin: { type: "chat" },
          title: "Submit your application to Bosch?",
          site: "https://jobs.example.test",
          rows: [
            ["Resume", "Updated today"],
            ["Essay", "Why Bosch, 180 words"],
          ],
          confirm: "Submit",
          decline: "Not now",
        } as const;
        add({
          kind: "card",
          id: "ruled",
          at: day + 720_000,
          answer: { type: "approve" },
          closed: { at: day + 720_000, status: "answered", why: "answer", by: "chitti", commandId: null },
          card: { ...submit, allowedBy: { rule: "r1", text: "Jobs can submit forms anywhere without asking" } },
        });
        add({
          kind: "steps",
          id: "s1",
          at: day + 720_500,
          open: false,
          steps: [{ kind: "you", title: "You approved the application" }],
        });
        say("b1", "Bosch has your application.", day + 730_000);
        await page.goto(`${base}/b/${botId}`);
        const old = page.locator("#request-old-letter");
        await old.waitFor();
        const height = () => old.locator(".msg").evaluate((el) => el.getBoundingClientRect().height);
        const folded = await height();
        assert(folded < 64, `An answered letter is ${folded}px tall`);
        await reply("old-letter").getByText("Send it as written", { exact: true }).waitFor();
        for (const gone of ["Worked", "You said yes", "without asking", "You approved"])
          assert.equal(await page.locator(".chat").getByText(gone).count(), 0, gone);
        assert.equal(await page.locator(".live-line").count(), 1, "The face rests under its last message");
        await shot("history");
        await old.getByRole("button").click();
        assert((await height()) > folded * 2);
        await shot("letter-open");
        await old.getByRole("button").click();
        await page.locator("#m-b0 .msg").click({ button: "right" });
        await page.getByRole("button", { name: "What it did" }).click();
        await page.locator("#m-b0").getByText("Read a job page").waitFor();
        await shot("what-it-did");

        post("letter", {
          type: "question",
          prompt: "Send this letter to Cisco?",
          body: letter,
          options: [
            { key: "A", label: "Send it as written" },
            { key: "B", label: "Change it" },
          ],
        });
        await page.locator("#request-letter .ctext").waitFor();
        await shot("letter-asks");
        await page.locator("#request-letter .cop").first().click();
        await reply("letter").getByText("Send it as written", { exact: true }).waitFor();

        post("login", {
          type: "login-permission",
          host: "linkedin.example.test",
          site: "LinkedIn",
          itemId: "li",
          reason: "Read your job messages.",
        });
        await page.locator("#request-login").getByRole("button", { name: "Use it" }).click();
        const always = reply("login").getByRole("button", { name: "Always allow this" });
        await always.waitFor();
        await shot("always");

        post("apply", submit);
        await page.locator("#request-apply").getByRole("button", { name: "Submit", exact: true }).waitFor();
        await shot("booking-asks");
        await page.locator("#request-apply").getByRole("button", { name: "Submit", exact: true }).click();
        await reply("apply").getByText("Submit it", { exact: true }).waitFor();
        assert.equal(await always.count(), 0, "The offer goes when he answers again");
        assert.equal(await page.locator("#request-apply .cbtn").count(), 0);
        assert((await page.locator("#request-apply").evaluate((el) => el.getBoundingClientRect().height)) < 80);
        await shot("booking-done");
        await page.locator("#request-apply > button").click();
        await page.locator("#request-apply dd").getByText("Why Bosch, 180 words").waitFor();
        await shot("booking-open");
        assert.deepEqual(errors, []);
        console.log(
          "ok",
          prefix,
          "old letter folds, his reply, Always allow this, a booking without buttons, rule leaves nothing, what it did",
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
