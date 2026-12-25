import { writeFileSync } from "node:fs";
import { openCallPage } from "./callPage.mjs";

const web = process.argv[2] ?? "http://127.0.0.1:5388";
const bot = process.env.BOT ?? "deskmate";
const dir = new URL("../../.verify/call-coworker/", import.meta.url).pathname;
const SAY = {
  small: "Hey, how's it going?",
  running: "What's running in T3 right now?",
  watch: "Can you keep an eye on my T3 threads for me, and tell me when one finishes?",
  why: "Wait, why couldn't you look at the threads yourself before?",
};
const ARCHITECTURE =
  /\b(?:workers?|helpers?|manager|routing|hand(?:ed|ing)? (?:it )?off|no tools|only hear back|threads I (?:started|didn['’]?t start)|can['’]?t (?:follow|open|look|see|check|watch|get (?:an? )?(?:automatic|update|ping))|don['’]?t have (?:a |any )?(?:direct|tools|access))\b/i;
const MOST_SECONDS = Number(process.env.MOST_SECONDS ?? 240);
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const fail = (why) => {
  log("FAIL:", why);
  process.exitCode = 1;
};
const { page, speak, firstSound, close } = await openCallPage({ say: SAY, dir, width: 1440, dark: false, log });
const state = () => fetch(`${web}/api/state`).then((res) => res.json());
const bits = async () => (await state()).bots[bot];
const call = async () => (await bits()).items.findLast((i) => i.kind === "call");
const quiet = (ms = 1_200, most = 60_000) =>
  page
    .waitForFunction((gap) => performance.now() - window.__speaker.loudAt > gap, ms, { timeout: most, polling: 50 })
    .catch(() => {});
const results = [];

async function turn(name, answerWithin = 150_000) {
  const said = await speak(name);
  const askedAt = Date.now() + said * 1000;
  const first = await firstSound(said, 10_000);
  log(`${name}: first sound ${first} ms after he stopped talking`);
  let answered = null;
  while (!answered && Date.now() - askedAt < answerWithin) {
    answered = (await bits()).items.find((i) => i.kind === "bot" && i.at > askedAt && !i.privateToChat);
    if (!answered) await page.waitForTimeout(250);
  }
  let heard = null;
  if (answered) {
    const wrote = await page.evaluate((ago) => performance.now() - ago, Date.now() - answered.at);
    heard = await page
      .waitForFunction((after) => window.__speaker.loudAt > after && window.__speaker.loudAt, wrote, {
        timeout: 30_000,
        polling: 20,
      })
      .then((handle) => handle.jsonValue())
      .then((at) => Math.round(at - wrote))
      .catch(() => null);
  }
  const answerMs = answered ? answered.at - askedAt + (heard ?? 0) : null;
  log(`${name}: answer spoken ${answerMs === null ? "never" : `${(answerMs / 1000).toFixed(1)} s`} after he stopped`);
  results.push({ name, firstSoundMs: first, answerMs, answer: answered?.text ?? null });
  await quiet();
}

const named = (await bits()).bot.name ?? bot;
await page.goto(`${web}/b/${bot}`);
await page.getByRole("button", { name: `Call ${named}`, exact: true }).waitFor();
await page.waitForTimeout(500);
const tapped = await page.evaluate((name) => {
  document.querySelector(`button[aria-label="Call ${name}"]`).click();
  return performance.now();
}, named);
const limit = setTimeout(async () => {
  fail(`the call reached ${MOST_SECONDS} s, so it was ended to save voice credits`);
  await page.locator(".capsule").getByRole("button", { name: "End call" }).click();
}, MOST_SECONDS * 1000);
const greeted = await page
  .waitForFunction((after) => window.__speaker.loudAt > after && window.__speaker.loudAt, tapped, {
    timeout: 20_000,
    polling: 10,
  })
  .then((handle) => handle.jsonValue());
log(`greeting: first sound ${Math.round(greeted - tapped)} ms after he tapped Call`);
await quiet(800);

const short = !!process.env.SHORT;
const small = short ? 0 : await speak("small");
if (!short) {
  const smallFirst = await firstSound(small, 10_000);
  log(`small: first sound ${smallFirst} ms after he stopped talking`);
  results.push({ name: "small", firstSoundMs: smallFirst, answerMs: smallFirst, answer: null });
  await quiet();
}
await turn("running");
await turn("watch");
if (!short) await turn("why", 45_000);

await page.locator(".capsule").getByRole("button", { name: "End call" }).click();
clearTimeout(limit);
const s = await state();
const record = s.bots[bot].items.findLast((i) => i.kind === "call");
const spoken = record.lines.filter((l) => l.role === "bot").map((l) => l.text);
for (const line of record.lines) log(`   ${line.role}: ${line.text}`);
const leaks = spoken.filter((line) => ARCHITECTURE.test(line));
if (leaks.length) fail(`the call talked about how it's built: ${leaks.join(" | ")}`);
const watching = !!s.t3Watch?.[bot] || Object.values(s.t3Threads ?? {}).some((t) => t.botId === bot && t.watched);
log(`watching his threads after the call: ${watching ? "yes" : "no"}`);
writeFileSync(`${dir}result-${Date.now()}.json`, JSON.stringify({ results, spoken, leaks, watching }, null, 2));
await close();
log(process.exitCode ? "failed" : "ok");
