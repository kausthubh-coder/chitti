import { openCallPage } from "./callPage.mjs";

const web = process.argv[2] ?? "http://127.0.0.1:5388";
const bot = process.env.BOT ?? "errands";
const dir = new URL("../../.verify/call-jobs/", import.meta.url).pathname;
const SAY = {
  small: "Hey, how's your day going?",
  two: "Two things at once, please, with a helper for the desks. Compare three standing desks under four hundred dollars on their makers' websites, and tell me who won the first Tour de France.",
  going: "How's it going with those?",
  stop: "Stop the standing desks. I don't need that anymore.",
  aside: "Hey Sam, could you pass me the salt please?",
  last: "One more thing. Write me a four line poem about rain.",
};
const MOST_SECONDS = Number(process.env.MOST_SECONDS ?? 200);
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
const texts = async () => (await bits()).items.flatMap((i) => (i.kind === "bot" ? [i.text] : []));
const linesNow = async () => (await call()).lines;
const quiet = (ms = 900, most = 20_000) =>
  page
    .waitForFunction((gap) => performance.now() - window.__speaker.loudAt > gap, ms, { timeout: most, polling: 50 })
    .catch(() => {});
const until = async (check, ms, what) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const found = await check();
    if (found) return found;
    await page.waitForTimeout(200);
  }
  fail(`never saw ${what}`);
  return null;
};
let shown = 0;
const showLines = async () => {
  const lines = await linesNow();
  for (const { role, text } of lines.slice(shown)) log(`   ${role}: ${text}`);
  shown = lines.length;
  return lines;
};
const says = async (name, wait = 8_000) => {
  const sound = await firstSound(await speak(name), wait);
  log(`${name}: first sound ${sound} ms after he stopped talking`);
  await quiet();
  await showLines();
  return sound;
};

await page.goto(`${web}/b/${bot}`);
await page.getByRole("button", { name: `Call ${bot}`, exact: true }).waitFor();
await page.waitForTimeout(500);
const tapped = await page.evaluate((name) => {
  document.querySelector(`button[aria-label="Call ${name}"]`).click();
  return performance.now();
}, bot);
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
await quiet(500);
await showLines();

await says("small");
await says("two");
await says("going");
const helpers = await until(
  async () => {
    const { works = [] } = await bits();
    return works.length && works;
  },
  40_000,
  "a helper on the desks",
);
log("helpers before the stop:", helpers?.map(({ task }) => task.slice(0, 80)).join(" | ") ?? "none");
await says("stop");
await until(
  async () => (await linesNow()).some((l) => l.role === "bot" && /^Stopped/.test(l.text)),
  15_000,
  "the stop confirmed",
).then(showLines);
await quiet();
await speak("aside");
const answeredAside = await firstSound(0, 3_500);
log(`aside: ${answeredAside === null ? "stayed quiet" : "made a sound"}`);
await showLines();
const result = await until(
  async () => (await linesNow()).some((l) => l.role === "bot" && /Garin/i.test(l.text)),
  30_000,
  "the other job's result on the call",
);
await quiet();
if (result) await showLines();
await says("last");
const answersBefore = (await texts()).length;
await page.locator(".capsule").getByRole("button", { name: "End call" }).click();
clearTimeout(limit);
log("hung up with work running");
await until(async () => (await call()).status === "ended", 5_000, "the call to end");
await until(async () => (await texts()).length > answersBefore, 120_000, "the last result in chat");
await until(async () => !(await bits()).turn, 120_000, "the work to end");
for (const item of (await bits()).items.filter((i) => ["user", "bot"].includes(i.kind)))
  log(`chat ${item.kind}${item.spoken ? " (spoken)" : ""}: ${item.text.replace(/\s+/g, " ").slice(0, 160)}`);
await page.screenshot({ path: `${dir}after.png` });
await close();
log(process.exitCode ? "failed" : "ok");
