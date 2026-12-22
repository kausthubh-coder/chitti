import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { chromium, firefox } from "playwright-core";
import { closeCard, postCard } from "../../apps/server/src/cards/ledger.ts";
import { boot, botId } from "../../apps/server/src/commands/approvalReview.fixture.ts";

const evidence = ".agents/reports/meet-copy";
mkdirSync(evidence, { recursive: true });
const app = boot(undefined, mkdtempSync(".chitti-dev/meet-copy-"));
const { log } = app.chitti;

function approve(code: string) {
  const id = crypto.randomUUID();
  postCard(
    log,
    botId,
    id,
    {
      type: "approval",
      title: "Join Google Meet and take notes?",
      action: "submit",
      answerOnCard: true,
      rows: [["Meeting", `https://meet.google.com/${code}?authuser=1`]],
      confirm: "Ask to join",
      decline: "Don't join",
    },
    { kind: "tool", tool: "approval", turnId: null },
  );
  closeCard(log, id, { status: "answered", by: "you", via: "web", why: "answer", answer: { type: "approve" } });
  return id;
}

function show(id: string, status: "live" | "joining", approvalId?: string) {
  log.append({ type: "meeting.changed", botId, meeting: { id, status, approvalId, at: Date.now() } });
}

try {
  assert.equal((await app.command({ type: "bot.create", id: botId, job: "", apps: [] })).ok, true);
  for (const engine of [chromium, firefox]) {
    const browser = await engine.launch(engine === chromium ? { channel: "chrome" } : {});
    try {
      const page = await browser.newPage({ reducedMotion: "reduce" });
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route("**/*", (route) =>
        route.request().url().startsWith(`${app.base}/`) ? route.continue() : route.abort(),
      );
      await page.addInitScript(() => {
        const writes: string[] = [];
        const gate = Promise.withResolvers<void>();
        const clipboard = {
          mode: "ok",
          writes,
          resolve: gate.resolve,
          async writeText(text: string) {
            writes.push(text);
            if (this.mode === "deny") throw new DOMException("Blocked", "NotAllowedError");
            if (this.mode === "hold") await gate.promise;
          },
        };
        Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
      });
      const strip = page.getByRole("region", { name: "inbox in Google Meet" });
      const copy = strip.getByRole("button", { name: "Copy meeting ID" });
      const copied = strip.getByText("Meeting ID copied", { exact: true });
      const failed = strip.getByRole("textbox", { name: "Meeting ID" });
      const mode = (value: string) =>
        page.evaluate((value) => Object.assign(navigator.clipboard, { mode: value }).mode, value);
      const id = crypto.randomUUID();
      const first = approve("abc-defg-hij");
      show(id, "joining", first);
      await page.goto(`${app.base}/b/${botId}`);
      await strip.getByRole("button", { name: "inbox: stop joining" }).waitFor();
      assert.equal(await copy.count(), 0);
      show(id, "live");
      await strip.getByRole("button", { name: "inbox: leave the meeting" }).waitFor();
      assert.equal(await copy.count(), 0);
      approve("foo-abcd-bar");
      show(id, "live", first);
      await copy.waitFor();
      for (const width of [390, 1440]) {
        for (const theme of ["light", "dark"]) {
          await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
          await page.evaluate((value) => localStorage.setItem("chitti-theme", value), theme);
          await page.reload();
          await copy.waitFor();
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          assert.equal(
            await strip
              .getByText("Taking notes in Google Meet")
              .evaluate(
                (title) =>
                  title.getBoundingClientRect().right <= title.closest("section")!.getBoundingClientRect().right,
              ),
            true,
          );
          const shot = (state: string) =>
            page.screenshot({ path: `${evidence}/${engine.name()}-${width}-${theme}-${state}.png` });
          await shot("live");
          const seq = log.state().seq;
          const requests: string[] = [];
          const onRequest = () => requests.push("request");
          page.on("request", onRequest);
          await copy.click();
          await copied.waitFor();
          await shot("copied");
          await mode("deny");
          await copy.click();
          await failed.waitFor();
          await shot("denied");
          await failed.click();
          assert.equal(
            await failed.evaluate((input: HTMLInputElement) =>
              input.value.slice(input.selectionStart!, input.selectionEnd!),
            ),
            "abc-defg-hij",
          );
          await mode("ok");
          await copy.click();
          await copied.waitFor();
          assert.deepEqual(
            await page.evaluate(() => Reflect.get(navigator.clipboard, "writes")),
            Array(3).fill("abc-defg-hij"),
          );
          assert.equal(log.state().seq, seq);
          assert.deepEqual(requests, []);
          page.off("request", onRequest);
          console.log(
            "PASS. Live code, feedback, manual selection, retry and no requests:",
            engine.name(),
            width,
            theme,
          );
        }
      }
      await copied.waitFor({ state: "hidden" });
      await mode("hold");
      await copy.click();
      assert.equal(await copy.isDisabled(), true);
      log.append({ type: "meeting.changed", botId, meeting: null });
      await strip.waitFor({ state: "detached" });
      show(crypto.randomUUID(), "live", approve("xyz-abcd-uvw"));
      await copy.waitFor();
      await page.evaluate(() => Reflect.get(navigator.clipboard, "resolve")());
      assert.equal(await copied.count(), 0);
      assert.equal(await copy.isEnabled(), true);
      await mode("ok");
      await copy.click();
      await copied.waitFor();
      assert.equal(await page.evaluate(() => Reflect.get(navigator.clipboard, "writes").at(-1)), "xyz-abcd-uvw");
      await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
      await copy.click();
      assert.equal(await failed.inputValue(), "xyz-abcd-uvw");
      assert.deepEqual(errors, []);
      console.log("PASS. Joining, leaving, a late clipboard write, a new room and a missing clipboard:", engine.name());
    } finally {
      await browser.close();
    }
  }
} finally {
  await app.close();
}
