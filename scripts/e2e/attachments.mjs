import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { chromium } from "playwright-core";
import { root } from "../checkout.mjs";

const base = process.argv[2] ?? "http://127.0.0.1:5465";
const botId = process.argv[3] ?? "errands";
const out = join(root, ".verify", "attachments");
mkdirSync(out, { recursive: true });

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
};
const png = (rgb, width = 480, height = 320) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => rgb).flat())]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

const picked = join(out, "picked.png");
writeFileSync(picked, png([230, 40, 40]));
const pasted = png([40, 80, 230]).toString("base64");
const state = async () => (await fetch(`${base}/api/state`)).json();
const bot = async () => (await state()).bots[botId];
const original = (await bot())?.bot;
assert(original, `no bot ${botId}; run the lab seed`);
const nameOf = (b) => b.name || b.id;

const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
page.setDefaultTimeout(8000);
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(`${base}/b/${botId}`);
const box = page.getByLabel(`Message ${nameOf(original)}`);
await box.waitFor();
const tiles = page.locator(".up li");
const attached = page.locator(".up li:not([aria-busy])");
const send = page.getByRole("button", { name: "Send", exact: true });
const mine = async (text) => (await bot()).items.filter((i) => i.kind === "user" && i.text === text);
const give = (target, type, files, text = "") =>
  target.evaluate(
    (el, { type, files, text }) => {
      const data = new DataTransfer();
      for (const { name, mime, b64 } of files)
        data.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type: mime }));
      if (text) data.setData("text/plain", text);
      const how = { bubbles: true, cancelable: true };
      const event =
        type === "paste"
          ? new ClipboardEvent(type, { ...how, clipboardData: data })
          : new DragEvent(type, { ...how, dataTransfer: data });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    },
    { type, files, text },
  );
const shotPng = { name: "image.png", mime: "image/png", b64: pasted };
const pdf = {
  name: "Lease agreement 2027.pdf",
  mime: "application/pdf",
  b64: Buffer.alloc(240_000).toString("base64"),
};
const body = page.locator(".chat");
const drop = page.locator(".filedrop");

const question = `Is the rent right? ${Date.now()}`;
const held = [];
let holding = true;
await page.route("**/api/bots/*/uploads", (route) => (holding ? held.push(route) : route.continue()));
const waitHeld = async (count) => {
  while (held.length < count) await page.waitForTimeout(20);
};

assert.equal(await give(body, "dragover", [pdf]), true);
await page.locator(".filedrop[data-over]").waitFor();
await page.waitForTimeout(200);
await page.screenshot({ path: join(out, "drop.png") });
assert.equal(await give(body, "drop", [pdf]), true);
assert.equal(await drop.getAttribute("data-over"), null);
await page.locator('.up li.doc[aria-busy="true"]', { hasText: "Lease agreement 2027.pdf" }).waitFor();
console.log("ok   a file dropped on the chat shows in the message box before it is uploaded");

await give(body, "paste", [shotPng]);
await page.locator('.up li.pic[aria-busy="true"] img').waitFor();
assert.equal(await tiles.count(), 2);
assert.match(await tiles.nth(1).getAttribute("title"), /^screenshot-\d{8}-\d{6}\.png$/);
assert.equal(await box.evaluate((el) => el === document.activeElement), true);
assert.equal(await give(box, "paste", [shotPng], "Rent\t1200"), false);
assert.equal(await tiles.count(), 2);
console.log("ok   an image pasted with nothing focused attaches; copied cells paste as text");

await waitHeld(1);
await page.waitForTimeout(400);
await page.screenshot({ path: join(out, "uploading.png") });
await held.shift().abort();
await page.locator(".up li.failed", { hasText: "Lease agreement 2027.pdf" }).getByText("Didn't attach").waitFor();
assert.equal(await page.locator(".compnote").count(), 0, "the file itself says it failed");
await waitHeld(1);
await held.shift().continue();
await page.waitForFunction(() => document.querySelectorAll(".up li:not([aria-busy]):not(.failed)").length === 1);
await page.screenshot({ path: join(out, "failed.png") });
await box.fill(question);
await send.click();
await page.getByText("Try Lease agreement 2027.pdf again or remove it, then send.").waitFor();
assert.equal((await mine(question)).length, 0);
await page.getByRole("button", { name: "Try Lease agreement 2027.pdf again" }).click();
await waitHeld(1);
await send.click();
await page.getByRole("button", { name: "Don't send yet" }).waitFor();
await page.waitForTimeout(300);
await page.screenshot({ path: join(out, "queued.png") });
assert.equal((await mine(question)).length, 0);
await held.shift().continue();
await tiles.first().waitFor({ state: "detached" });
while (!(await mine(question)).length) await page.waitForTimeout(50);
const [asked, ...again] = await mine(question);
assert.equal(again.length, 0);
assert.equal(asked.attachments.length, 2);
console.log("ok   one failed file goes again by itself, and Send waits for it and sends once");

await give(body, "drop", [pdf]);
await waitHeld(1);
await page.getByRole("button", { name: "Remove Lease agreement 2027.pdf" }).click();
assert.equal(await tiles.count(), 0);
await held
  .shift()
  .abort()
  .catch(() => {});
holding = false;
await give(
  body,
  "drop",
  Array.from({ length: 12 }, (_, i) => ({ ...shotPng, name: `photo ${i + 1}.png` })),
);
await page.getByText("A message can have up to 10 files. 2 were left out.").waitFor();
await page.waitForFunction(() => document.querySelectorAll(".up li:not([aria-busy])").length === 10);
assert.deepEqual(
  await tiles.evaluateAll((all) => all.map((li) => li.title)),
  Array.from({ length: 10 }, (_, i) => `photo ${i + 1}.png`),
);
await page.screenshot({ path: join(out, "ten.png") });
await page.getByRole("button", { name: "Open photo 10.png" }).click();
await page.getByRole("dialog", { name: "photo 10.png" }).waitFor();
await page.keyboard.press("Escape");
await page.getByRole("dialog", { name: "photo 10.png" }).waitFor({ state: "detached" });
for (let i = 10; i > 0; i--) await page.getByRole("button", { name: `Remove photo ${i}.png`, exact: true }).click();
await page.getByRole("button", { name: "Dismiss notice" }).click();
console.log("ok   an upload can be removed halfway, 12 files keep the first 10 in order, and a picture opens");

await page.getByRole("button", { name: "Add", exact: true }).click();
const chooser = page.waitForEvent("filechooser");
await page.getByRole("button", { name: "Photos and files" }).click();
await (await chooser).setFiles(picked);
await attached.first().waitFor();
await give(box, "paste", [shotPng]);
await page.waitForFunction(() => document.querySelectorAll(".up li:not([aria-busy])").length === 2);
const marker = `attachments e2e ${Date.now()}`;
await box.fill(marker);
await page.screenshot({ path: join(out, "tray.png") });
console.log("ok   picked and pasted images wait in the tray");

await send.click();
const deadline = Date.now() + 30_000;
let sent = null;
let reply = null;
while (!reply && Date.now() < deadline) {
  const items = (await bot()).items;
  const at = items.findIndex((i) => i.kind === "user" && i.text === marker);
  sent = items[at] ?? null;
  reply = at >= 0 ? items.slice(at + 1).find((i) => i.kind === "bot" && /\(saw 2 images\)/.test(i.text)) : null;
  if (!reply) await new Promise((r) => setTimeout(r, 300));
}
assert.equal(sent?.attachments?.length, 2, "the message keeps both attachments");
assert(reply, "the bot's turn received both images");
await page.waitForFunction(() =>
  [...document.querySelectorAll(".mrow.me img")].slice(-2).every((i) => i.complete && i.naturalWidth > 0),
);
assert.equal(await page.locator(".up").count(), 0, "the tray empties after send");
await page.screenshot({ path: join(out, "sent.png") });
console.log(`ok   the bot's turn got 2 images: ${sent.attachments.map((a) => a.path).join(", ")}`);

const rename = async (from, to) => {
  await page.getByRole("button", { name: `${from}: details` }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Face and name" });
  await sheet.getByRole("textbox", { name: "Name", exact: true }).fill(to);
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByRole("button", { name: `${to}: details` }).waitFor();
};
const renamed = `Renamed ${Date.now() % 10000}`;
await rename(nameOf(original), renamed);
await page.reload();
await page.getByLabel(`Message ${renamed}`).waitFor();
assert.equal(new URL(page.url()).pathname, `/b/${botId}`);
assert.deepEqual(
  { id: (await bot()).bot.id, name: (await bot()).bot.name },
  { id: botId, name: renamed },
  "the rename keeps the id and survives a reload",
);
await page.screenshot({ path: join(out, "renamed.png") });
console.log(`ok   renamed ${botId} to "${renamed}"; the id and URL stayed`);

await rename(renamed, nameOf(original));
assert.equal(nameOf((await bot()).bot), nameOf(original));
console.log(`ok   put the name back to "${nameOf(original)}"`);

assert.deepEqual(errors, []);
await browser.close();
