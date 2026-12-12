import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";

const web = process.argv[2] ?? "http://127.0.0.1:5388";
const width = Number(process.argv[3] ?? 1440);
const dark = process.argv[4] === "dark";
const dir = new URL("../../.verify/call/", import.meta.url).pathname;
mkdirSync(dir, { recursive: true });
const QUESTIONS = [
  "Hi school, quick one. What is seven times eight?",
  "Can you have Sol count how many files are in your folder, and tell me the number?",
];
QUESTIONS.forEach((text, i) => {
  const wav = `${dir}q${i + 1}.wav`;
  if (existsSync(wav)) return;
  execFileSync("say", ["-o", `${dir}q${i + 1}.aiff`, text]);
  execFileSync("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    `${dir}q${i + 1}.aiff`,
    "-ar",
    "48000",
    "-ac",
    "1",
    wav,
  ]);
});
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--autoplay-policy=no-user-gesture-required"],
});
const context = await browser.newContext({
  viewport: { width, height: width < 600 ? 844 : 900 },
  colorScheme: dark ? "dark" : "light",
  permissions: ["microphone"],
});
for (const n of [1, 2])
  await context.route(`**/__q${n}.wav`, (route) =>
    route.fulfill({ body: readFileSync(`${dir}q${n}.wav`), contentType: "audio/wav" }),
  );
if (dark) await context.addInitScript(() => localStorage.setItem("chitti-theme", "dark"));
await context.addInitScript(() => {
  const ctx = new AudioContext({ sampleRate: 48000 });
  const dest = ctx.createMediaStreamDestination();
  const silence = ctx.createConstantSource();
  silence.offset.value = 0;
  silence.connect(dest);
  silence.start();
  window.__speak = async (url) => {
    await ctx.resume();
    const buf = await ctx.decodeAudioData(await (await fetch(url)).arrayBuffer());
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(dest);
    src.start();
    return buf.duration;
  };
  navigator.mediaDevices.getUserMedia = async () => {
    await ctx.resume();
    return dest.stream;
  };
});
const page = await context.newPage();
page.on("console", (m) => m.type() === "error" && log("console error:", m.text()));
await page.goto(`${web}/b/school`);
if (process.env.RING) {
  await page.getByLabel("Message school").fill(process.env.RING);
  await page.keyboard.press("Enter");
  log("asked school to call");
  const ring = page.getByRole("alertdialog", { name: "school is calling" });
  await ring.waitFor({ timeout: 120_000 });
  log("ringing:", (await ring.textContent()).replace(/\s+/g, " "));
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${dir}ring-${width}-${dark ? "dark" : "light"}.png` });
  await ring.getByRole("button", { name: "Answer" }).click();
} else {
  await page.getByRole("button", { name: "Call school", exact: true }).click();
  log("clicked Call school");
}
const dialog = page.getByRole("dialog", { name: "Call with school" });
await dialog.waitFor();
await page.waitForFunction(() => /\d+:\d\d/.test(document.querySelector('[role="dialog"]')?.textContent ?? ""), null, {
  timeout: 30_000,
});
log("call is live:", (await dialog.textContent()).replace(/\s+/g, " ").slice(0, 120));
await page.waitForTimeout(2500);
await page.screenshot({ path: `${dir}live-${width}-${dark ? "dark" : "light"}.png` });

const said = async (n, until, ms) => {
  log(`speaking q${n}:`, (await page.evaluate((u) => window.__speak(u), `/__q${n}.wav`)).toFixed(1), "s");
  await page.waitForFunction(until, null, { timeout: ms });
};
const lines = () =>
  fetch(`${web}/api/state`)
    .then((r) => r.json())
    .then((s) => s.bots.school.items.filter((i) => i.kind === "call").at(-1));

if (process.env.RING) {
  for (let i = 0; i < 40 && !(await lines()).lines.some((l) => l.role === "bot"); i++) await page.waitForTimeout(500);
  await page.waitForTimeout(3000);
  log("bot opened with:", (await lines()).lines.map((l) => `${l.role}: ${l.text}`).join(" | "));
  await page.screenshot({ path: `${dir}opener-${width}-${dark ? "dark" : "light"}.png` });
} else
  await said(1, () => /56|fifty[- ]six/i.test(document.querySelector('[role="dialog"]')?.textContent ?? ""), 40_000);
for (
  let i = 0;
  !process.env.RING && i < 30 && !(await lines()).lines.some((l) => l.role === "bot" && /56|fifty/i.test(l.text));
  i++
)
  await page.waitForTimeout(500);
log("bot answered q1:", (await lines()).lines.map((l) => `${l.role}: ${l.text}`).join(" | "));
await page.screenshot({ path: `${dir}answer-${width}-${dark ? "dark" : "light"}.png` });

if (process.env.DELEGATE) {
  const before = await lines();
  await said(2, () => true, 5_000);
  const deadline = Date.now() + 120_000;
  let call = await lines();
  let shot = false;
  const reported = () =>
    call.lines
      .slice(before.lines.length)
      .some(
        (line) =>
          line.role === "bot" &&
          /(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) (?:regular |top.level )?files?\b/i.test(line.text),
      );
  while (Date.now() < deadline && !reported()) {
    await page.waitForTimeout(1000);
    if (!shot && (await page.locator(".doingnow").count())) {
      shot = true;
      await page.screenshot({ path: `${dir}working-${width}-${dark ? "dark" : "light"}.png` });
      log("the bot's step shows on the call screen");
    }
    call = await lines();
  }
  log("Handoff:", call.done.join(" | "));
  log("transcript:", call.lines.map((l) => `${l.role}: ${l.text}`).join(" | "));
  if (!reported() || call.done.length <= before.done.length) process.exitCode = 1;
}

await dialog.getByRole("button", { name: "End call" }).click();
await page.locator(".callitem").last().waitFor();
await page.waitForTimeout(800);
const item = await lines();
log("ended:", item.status, `${item.lines.length} lines`, item.done);
await page.locator(".callitem").last().getByRole("button", { name: "Transcript" }).click();
await page.screenshot({ path: `${dir}after-${width}-${dark ? "dark" : "light"}.png` });
await browser.close();
log(process.exitCode ? "failed" : "ok");
