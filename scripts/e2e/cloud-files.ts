import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { createChitti } from "../../apps/server/src/app.ts";
import { loadConfig } from "../../apps/server/src/config.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";
import { keychainSecret } from "../../apps/server/src/logins/keychain.ts";
import { cloudAccess } from "../../apps/server/src/pages/cloudFiles.ts";
import { root } from "../checkout.mjs";

const VIDEO_BYTES = 130_000_000;
const home = mkdtempSync(join(tmpdir(), "chitti-cloud-e2e-"));
const shots = join(root, ".verify", "cloud-files");
mkdirSync(shots, { recursive: true });
const config = loadConfig({ PORT: "5999", CHITTI_HOME: home });
const key =
  process.env.CHITTI_CLOUD_FILES_KEY?.trim() || (await keychainSecret(config.cloudFilesItem, "Chitti files").read());
const access = key ? cloudAccess(key, config.cloudFilesBucket) : null;
assert(access, `no R2 key: set CHITTI_CLOUD_FILES_KEY or save ${config.cloudFilesItem} in the keychain`);
assert.equal(access.bucket, "chitti-files-dev");

const botId = `e2e-${Date.now()}`;
const chitti = createChitti({
  home,
  toolsBaseUrl: "http://127.0.0.1:1",
  sharedSkills: join(home, "shared-skills"),
  harnesses: { codex: new FakeHarness("codex"), claude: new FakeHarness("claude") },
  cloudFiles: access,
  report: (line) => console.log(`     ${line}`),
});
const server = startHttp({ ...config, port: 0, chitti, whoIs: trustLocal });
const base = `http://127.0.0.1:${server.port}`;
const command = (body: object) =>
  fetch(`${base}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ commandId: crypto.randomUUID(), command: body }),
  });
const browser = await chromium.launch({ channel: "chrome", headless: true });
let running = true;
try {
  await command({ type: "bot.create", id: botId, job: "Keeps files.", apps: [] });
  const video = new Uint8Array(VIDEO_BYTES);
  for (let i = 0; i < VIDEO_BYTES; i += 4096) video[i] = (i / 4096) % 251;
  const clip = join(home, "holiday.mp4");
  await Bun.write(clip, video);
  const digest = Bun.SHA256.hash(video, "hex");

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "light" });
  await page.addInitScript(() => localStorage.setItem("chitti-theme", "system"));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const puts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "PUT") puts.push(new URL(r.url()).host);
  });
  await page.goto(`${base}/b/${botId}`);
  const attach = async (path: string) => {
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Photos and files" }).click();
    await (await chooser).setFiles(path);
  };
  const started = Date.now();
  await attach(clip);
  await page.locator('.up [role="progressbar"][aria-valuenow]').waitFor({ timeout: 60_000 });
  for (const [width, theme] of [
    [1440, "light"],
    [1440, "dark"],
    [390, "light"],
    [390, "dark"],
  ] as const) {
    await page.setViewportSize({ width, height: 900 });
    await page.emulateMedia({ colorScheme: theme });
    await page.screenshot({ path: join(shots, `uploading-${width}-${theme}.png`) });
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".up li:not([aria-busy])").first().waitFor({ timeout: 600_000 });
  console.log(`ok   ${VIDEO_BYTES / 1e6} MB video attached in ${Math.round((Date.now() - started) / 1000)} s`);
  assert.deepEqual(puts, [new URL(access.endpoint).host]);
  const saved = join(home, "bots", botId, "files", "holiday.mp4");
  assert.equal(Bun.SHA256.hash(await Bun.file(saved).bytes(), "hex"), digest);
  console.log("ok   it went straight to R2, and the bot's folder has the same bytes");

  const notes = join(home, "notes.csv");
  await Bun.write(notes, "day,plan\nMonday,pack\n");
  await attach(notes);
  await page.locator(".up li:not([aria-busy])").nth(1).waitFor();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  const get = page.getByRole("link", { name: "Download notes.csv" });
  await get.waitFor();
  await page.screenshot({ path: join(shots, "sent.png") });

  const online = page.waitForEvent("download");
  await get.click();
  const first = await online;
  assert.equal(first.suggestedFilename(), "notes.csv");
  assert.equal(await Bun.file(await first.path()).text(), "day,plan\nMonday,pack\n");
  console.log("ok   download works with the Mac on");

  await server.stop(true);
  running = false;
  await page.waitForFunction(
    () => document.querySelector<HTMLAnchorElement>("a.get")?.host.endsWith("r2.cloudflarestorage.com"),
    null,
    { timeout: 30_000 },
  );
  const offline = page.waitForEvent("download");
  await get.click();
  const second = await offline;
  assert.equal(second.suggestedFilename(), "notes.csv");
  assert.equal(await Bun.file(await second.path()).text(), "day,plan\nMonday,pack\n");
  await page.screenshot({ path: join(shots, "mac-off.png") });
  console.log("ok   download works with the Mac off");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  if (running) await server.stop(true);
  await chitti.cloudFiles?.forget(botId);
  await chitti.close();
  rmSync(home, { recursive: true, force: true });
}
