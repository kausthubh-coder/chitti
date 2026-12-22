import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { chromium } from "playwright-core";
import { readEnv, root } from "../checkout.mjs";

const env = readEnv();
const base = process.argv[2] ?? `http://127.0.0.1:${env.PORT_WEB}`;
assert.equal(base, `http://127.0.0.1:${env.PORT_WEB}`);
assert.equal(env.CHITTI_HARNESS, "fake");
assert.equal((await (await fetch(`${base}/api/health`)).json()).version, "dev");
const state = async () => (await (await fetch(`${base}/api/state`)).json()).bots.errands;
const initial = await state();
assert(
  initial?.items.some((i) => i.kind === "bot" && i.text.includes("Dr. Patel")),
  "Use the seeded fake lab",
);
const out = join(root, ".verify", "reply-tools");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.setDefaultTimeout(8500);
const button = (name, el = page) => el.getByRole("button", { name, exact: true });
const message = page.getByLabel("Message errands", { exact: true });
const reply = page.locator(".mrow:not(.me)").filter({ hasText: "Booked Tue Oct 28" }).first();
const shot = async (name) => page.screenshot({ path: join(out, `${name}.png`), animations: "disabled" });
const selected = async (row, words) => {
  await row.locator("article").scrollIntoViewIfNeeded();
  await row.locator("article").evaluate((article, words) => {
    const walk = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const node = walk.currentNode;
      const index = node.textContent.indexOf(words);
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + words.length);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return;
    }
    throw Error("Missing selection text");
  }, words);
  await button("Add to chat").waitFor();
};
try {
  await page.addInitScript(() => {
    window.fixture = { spoken: [], stops: 0, tracks: [], mode: "ok", frames: [], rejected: null };
    const f = window.fixture;
    const voice = { default: true, lang: "en-US", localService: true };
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        getVoices: () => [{ lang: "en-US", default: true, localService: false }, voice],
        speak: (utterance) => f.spoken.push(utterance),
        cancel: () => {
          f.stops++;
        },
      },
    });
    window.SpeechSynthesisUtterance = class {
      constructor(text) {
        this.text = text;
      }
    };
    navigator.mediaDevices.getDisplayMedia = async (options) => {
      if (options.audio !== false) throw Error("Audio requested");
      if (f.mode === "deny") throw new DOMException("Denied", "NotAllowedError");
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 500;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#aa3322";
      ctx.fillRect(0, 0, 800, 500);
      ctx.fillStyle = "#1266f5";
      ctx.fillRect(165, 100, 470, 300);
      const stream = canvas.captureStream(5);
      f.tracks.push(stream.getVideoTracks()[0]);
      f.frames.push(canvas);
      Object.defineProperty(f.tracks.at(-1), "label", { value: f.mode === "second" ? "Lab Notes" : "Lab Calendar" });
      if (f.mode === "wait")
        await new Promise((resolve) => {
          f.resume = resolve;
        });
      return stream;
    };
    const original = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      if (typeof data === "string" && data.includes('"chat.send"')) {
        const parsed = JSON.parse(data);
        if (parsed.command?.text === "Delayed rejection") {
          f.rejected = () =>
            this.dispatchEvent(
              new MessageEvent("message", {
                data: JSON.stringify({
                  type: "receipt",
                  receipt: { commandId: parsed.commandId, ok: false, error: "Local fixture rejected the send." },
                }),
              }),
            );
          return;
        }
      }
      return original.call(this, data);
    };
  });
  await page.goto(`${base}/b/errands`);
  await message.waitFor();
  await reply.hover();
  await button("Read aloud", reply).click();
  assert.deepEqual(
    await page.evaluate(() => [
      window.fixture.spoken[0].text.includes("Dr. Patel"),
      window.fixture.spoken[0].voice.localService,
    ]),
    [true, true],
  );
  await button("Stop reading", reply).click();
  await reply.locator("article").click({ button: "right" });
  await button("Read aloud", reply.locator(".tbmenu")).click();
  await page.evaluate(() => window.fixture.spoken[0].onend());
  await button("Stop reading", reply).waitFor();
  assert.equal(await page.evaluate(() => window.fixture.stops), 1);
  await page.evaluate(() => window.fixture.spoken.at(-1).onend());
  await button("Read aloud", reply).waitFor();
  console.log("PASS on-device speech selection, right click, stop, stale completion and finish");
  await message.fill("Can I change it?");
  await selected(reply, "Dr. Patel");
  await shot("selected");
  await button("Add to chat").click();
  const chip = page.locator(".replyto");
  assert.equal((await chip.textContent()).trim(), "Dr. Patel");
  assert.equal(await message.inputValue(), "Can I change it?");
  await shot("quote");
  assert.equal(await button("Cancel reply").count(), 0);
  await button("errands: details").click();
  await button("Search").click();
  const search = page.getByLabel("Search this chat");
  await search.fill("Dr. Patel");
  await page.locator('article[data-found="true"]').waitFor();
  await search.press("Escape");
  assert.equal((await chip.textContent()).trim(), "Dr. Patel");
  assert.equal(await message.inputValue(), "Can I change it?");
  console.log("PASS the excerpt keeps the conversation readable and survives a search");
  await button("Remove quote").click();
  assert.equal(await message.inputValue(), "Can I change it?");
  await selected(reply, "Dr. Patel");
  await button("Add to chat").click();
  const text = `Can I change it? ${Date.now()}`;
  await message.fill(text);
  await message.press("Enter");
  const sent = page.locator(".mrow.me").filter({ hasText: text });
  await sent.locator(".quote").waitFor();
  const item = (await state()).items.find((v) => v.kind === "user" && v.text === text);
  assert.deepEqual(item.replyTo, {
    id: initial.items.find((i) => i.kind === "bot" && i.text.includes("Booked Tue Oct 28")).id,
    from: "errands",
    text: "Dr. Patel",
    excerpt: true,
  });
  await sent.locator(".quote").click();
  await reply.evaluate((el) => {
    if (!el.classList.contains("flash")) throw Error("Missing origin");
  });
  console.log("PASS selected quote survives a real lab send and links back to its message");
  await message.fill("Delayed rejection");
  await message.press("Enter");
  await message.fill("Keep this draft");
  await page.evaluate(() => window.fixture.rejected());
  await button("Review", page.locator(".saved-draft")).waitFor();
  assert.equal(await message.inputValue(), "Keep this draft");
  await button("Review", page.locator(".saved-draft")).click();
  assert.equal(await message.inputValue(), "Delayed rejection");
  await button("Review", page.locator(".saved-draft")).click();
  assert.equal(await message.inputValue(), "Keep this draft");
  await button("Discard saved draft").click();
  console.log("PASS a delayed negative receipt preserves both drafts until the writer chooses");
  let uploads = 0;
  page.on("request", (req) => {
    if (req.method() === "POST" && req.url().includes("/files?")) {
      uploads++;
    }
  });
  const openPicker = async () => {
    await button("Add").click();
    await page.getByRole("button", { name: /Point and chat/ }).click();
  };
  await openPicker();
  const picker = page.getByRole("dialog", { name: "Select a screen area" });
  await picker.waitFor();
  assert.equal(await page.evaluate(() => window.fixture.tracks.at(-1).readyState), "ended");
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "detached" });
  assert.equal(uploads, 0);
  await page.evaluate(() => {
    window.fixture.mode = "deny";
  });
  await openPicker();
  await page.locator(".compnote", { hasText: "Couldn’t pick" }).waitFor();
  assert.equal(uploads, 0);
  assert.equal(await message.inputValue(), "Keep this draft");
  await button("Dismiss notice").click();
  await page.evaluate(() => {
    window.fixture.mode = "ok";
  });
  await openPicker();
  await picker.waitFor();
  const area = picker.locator(".pickframe");
  const { x, y, width, height } = await area.boundingBox();
  await page.mouse.move(x + width * 0.32, y + height * 0.35);
  const hover = area.locator(".hover-preview");
  await hover.waitFor();
  const clickRegion = await hover.boundingBox();
  assert(Math.abs(clickRegion.width - width * 0.4) < 1 && Math.abs(clickRegion.height - height * 0.4) < 1);
  assert(await button("Add to draft").isDisabled());
  assert.equal(uploads, 0);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.67, y + height * 0.65, { steps: 3 });
  await page.mouse.up();
  await shot("crop");
  const uploadResponse = page.waitForResponse((r) => r.request().method() === "POST" && r.url().includes("/files?"));
  await button("Add to draft").click();
  await page.locator(".pick-source", { hasText: "Lab Calendar" }).waitFor();
  assert.equal(uploads, 1);
  const preview = await page
    .locator(".screen-shot img")
    .evaluate(async (img) => Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer())));
  const { path } = await (await uploadResponse).json();
  const botRoot = resolve(root, ".chitti-dev", "bots", "errands");
  const filePath = resolve(botRoot, path);
  assert(filePath.startsWith(botRoot + sep));
  assert.equal(resolve(env.CHITTI_HOME), resolve(root, ".chitti-dev"));
  assert.deepEqual(Buffer.from(preview), readFileSync(filePath));
  const pixels = await page.locator(".screen-shot img").evaluate(async (img) => {
    await img.decode();
    const c = document.createElement("canvas");
    const context = c.getContext("2d");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    context.drawImage(img, 0, 0);
    const bytes = context.getImageData(0, 0, c.width, c.height).data;
    let red = 0;
    for (let i = 0; i < bytes.length; i += 4) if (bytes[i] > bytes[i + 2]) red++;
    return [c.width, c.height, red, bytes[2]];
  });
  assert(
    pixels[0] > 270 && pixels[0] < 290 && pixels[1] > 142 && pixels[1] < 160 && pixels[2] === 0 && pixels[3] > 215,
    JSON.stringify(pixels),
  );
  await shot("screen-draft");
  await page.evaluate(() => {
    window.fixture.mode = "second";
  });
  await openPicker();
  await area.waitFor();
  await area.focus();
  await area.press("Space");
  await area.press("Shift+ArrowRight");
  await picker.getByText(/330 × 200/).waitFor();
  await button("Add to draft").click();
  await page.locator(".pick-source", { hasText: "Lab Notes" }).waitFor();
  assert.equal(uploads, 2);
  assert.deepEqual(await page.locator(".pick-source").allTextContents(), ["Lab Calendar", "Lab Notes"]);
  await shot("two-picks");
  await page.locator(".screen-shot").filter({ hasText: "Lab Notes" }).locator("button.x").click();
  assert.deepEqual(await page.locator(".pick-source").allTextContents(), ["Lab Calendar"]);
  console.log("PASS exact hover preview, two distinct app picks, keyboard resizing and independent removal");
  const go = async (id) => {
    await page
      .locator(".side nav .bot")
      .filter({ has: page.locator("b", { hasText: id }) })
      .first()
      .click();
    await page.getByLabel(`Message ${id}`, { exact: true }).waitFor();
  };
  await go("school");
  assert.equal(await page.locator(".screen-shot").count(), 0);
  await go("errands");
  assert.equal(await message.inputValue(), "Keep this draft");
  await page.locator(".pick-source", { hasText: "Lab Calendar" }).waitFor();
  await page.locator(".screen-shot button.x").click();
  assert.equal(await page.locator(".screen-shot").count(), 0);
  console.log("PASS stopped tracks, cancel, refusal, exact cropped pixels, source label and draft isolation");
  await page.evaluate(() => {
    window.fixture.mode = "wait";
  });
  await openPicker();
  await page.waitForFunction(() => !!window.fixture.resume);
  await go("school");
  await page.evaluate(() => window.fixture.resume());
  await page.waitForFunction(() => window.fixture.tracks.every((t) => t.readyState === "ended"));
  assert.equal(uploads, 2);
  assert.equal(await page.locator(".screenpick").count(), 0);
  console.log("PASS a late source selection after switching bots is stopped and never uploaded");
  await go("errands");
  const scroller = page
    .locator(".chatbar ~ .scroll")
    .filter({ has: page.locator(".chat") })
    .first();
  if ((await scroller.evaluate((el) => el.scrollHeight - el.clientHeight)) > 600) {
    await scroller.evaluate((el) => {
      el.scrollTop = 105;
    });
    await button("Jump to latest").waitFor();
    await go("school");
    await go("errands");
    await button("Jump to latest").waitFor();
    const afterSwitch = await scroller.evaluate((el) => el.scrollTop);
    assert(Math.abs(afterSwitch - 105) < 10, `On return scrollTop was ${afterSwitch}`);
    await page.reload();
    await message.waitFor();
    await button("Jump to latest").waitFor();
    const afterReload = await scroller.evaluate((el) => el.scrollTop);
    assert(Math.abs(afterReload - 105) < 10, `On reload scrollTop was ${afterReload}`);
    await button("Jump to latest").click();
    await button("Jump to latest").waitFor({ state: "detached" });
    console.log("PASS reading position after a bot switch and full reload");
  }
  await page.waitForFunction(
    async () => {
      const response = await fetch("/api/health");
      const health = await response.json();
      return !health.busy.includes("errands");
    },
    null,
    { polling: 300, timeout: 45000 },
  );
  const url = `https://github.com/example/chitti-demo/pull/${Math.floor(Date.now() / 100)}`;
  await message.fill(`reply: ${url}`);
  await message.press("Enter");
  const pr = page.locator(`.prlink[href="${url}"]`);
  await pr.waitFor({ timeout: 15000 });
  assert.equal(await pr.getAttribute("href"), url);
  await shot("pr");
  console.log("PASS a standalone bot PR link renders as a local card with its original target");
  for (const width of [1440, 390]) {
    for (const theme of ["light", "dark"]) {
      await page.setViewportSize({ width, height: width === 1440 ? 900 : 844 });
      await page.evaluate((theme) => localStorage.setItem("chitti-theme", theme), theme);
      await page.reload();
      await message.waitFor();
      await pr.waitFor();
      await pr.scrollIntoViewIfNeeded();
      const side = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert(side <= 1);
      await shot(`chat-${theme}-${width}`);
    }
  }
  assert.deepEqual(errors, []);
  console.log("PASS chat in light and dark at both widths");
} catch (e) {
  await shot("failed");
  console.error(errors);
  throw e;
} finally {
  await browser.close();
}
