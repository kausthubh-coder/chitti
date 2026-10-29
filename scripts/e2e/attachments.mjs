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
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(`${base}/b/${botId}`);
const box = page.getByLabel(`Message ${nameOf(original)}`);
await box.waitFor();
await page.getByRole("button", { name: "Add", exact: true }).click();
const chooser = page.waitForEvent("filechooser");
await page.getByRole("button", { name: /Attach screenshots/ }).click();
await (await chooser).setFiles(picked);
await page.locator(".tray li").first().waitFor();
await box.evaluate((el, b64) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const data = new DataTransfer();
  data.items.add(new File([bytes], "image.png", { type: "image/png" }));
  el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
}, pasted);
await page.waitForFunction(() => document.querySelectorAll(".tray li").length === 2);
const marker = `attachments e2e ${Date.now()}`;
await box.fill(marker);
await page.screenshot({ path: join(out, "tray.png") });
console.log("ok   picked and pasted images wait in the tray");

await page.getByRole("button", { name: "Send", exact: true }).click();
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
  [...document.querySelectorAll(".msg.me .atts img")].slice(-2).every((i) => i.complete && i.naturalWidth > 0),
);
assert.equal(await page.locator(".tray").count(), 0, "the tray empties after send");
await page.screenshot({ path: join(out, "sent.png") });
console.log(`ok   the bot's turn got 2 images: ${sent.attachments.map((a) => a.path).join(", ")}`);

const renamed = `Renamed ${Date.now() % 10000}`;
await page.getByRole("button", { name: `${nameOf(original)}: details` }).click();
await page.getByRole("button", { name: `Rename ${nameOf(original)}` }).click();
await page.getByRole("textbox", { name: "Name", exact: true }).fill(renamed);
await page.getByRole("textbox", { name: "Name", exact: true }).press("Enter");
await page.getByRole("button", { name: `${renamed}: details` }).waitFor();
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

await page.getByRole("button", { name: `${renamed}: details` }).click();
await page.getByRole("button", { name: `Rename ${renamed}` }).click();
await page.getByRole("textbox", { name: "Name", exact: true }).fill(original.name ?? "");
await page.getByRole("textbox", { name: "Name", exact: true }).press("Enter");
await page.getByRole("button", { name: `${nameOf(original)}: details` }).waitFor();
assert.equal((await bot()).bot.name, original.name);
console.log(`ok   put the name back to "${nameOf(original)}"`);

assert.deepEqual(errors, []);
await browser.close();
