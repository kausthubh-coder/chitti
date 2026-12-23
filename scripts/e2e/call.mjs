import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { openCallPage } from "./callPage.mjs";

const args = process.argv.slice(2).filter((arg) => arg !== "--pin");
const pin = process.argv.includes("--pin");
const web = args[0] ?? "http://127.0.0.1:5388";
const width = Number(args[1] ?? 1440);
const dark = args[2] === "dark";
const bot = process.env.BOT ?? "school";
const tag = `${width}-${dark ? "dark" : "light"}`;
const dir = new URL("../../.verify/call/", import.meta.url).pathname;
const SAY = {
  hello: "Hi there. Can you hear me okay?",
  task: "Remind me to submit the chem lab report on Thursday at 7 PM.",
  count: "While we wait, count slowly from one to forty, out loud, by yourself.",
  stop: "Okay, stop there. Thanks, that's all for now.",
};
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);
const fail = (why) => {
  log("FAIL:", why);
  process.exitCode = 1;
};

const { page, speak, firstSound, close } = await openCallPage({ say: SAY, dir, width, dark, log });
const state = async () => {
  for (;;) {
    const res = await fetch(`${web}/api/state`).catch(() => null);
    const json = res?.ok ? await res.json().catch(() => null) : null;
    if (json) return json;
    log("the Mac didn't answer /api/state, retrying");
    await page.waitForTimeout(1000);
  }
};
const call = () => state().then((s) => s.bots[bot].items.filter((i) => i.kind === "call").at(-1));
const transcript = (c) => c.lines.map((l) => `${l.role}: ${l.text}`).join(" | ");
const shot = (name) => page.screenshot({ path: `${dir}${name}-${tag}.png` });
const botLinesAfter = async (count, test, ms) => {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const c = await call();
    const fresh = c.lines.slice(count).filter((l) => l.role === "bot");
    if (fresh.some((l) => test.test(l.text))) return c;
    await page.waitForTimeout(500);
  }
  return null;
};
const waitState = (voice, ms) => page.locator(`.callwave.${voice}`).waitFor({ timeout: ms });

await page.goto(`${web}/b/${bot}`);
await page.getByRole("button", { name: `Call ${bot}`, exact: true }).click();
log(`clicked Call ${bot}`);
const card = page.locator(".capsule");
await card.waitFor();
await card.getByRole("timer").waitFor({ timeout: 30_000 });
await card.getByRole("button", { name: "Transcript", exact: true }).click();
await waitState("speaking", 30_000);
log("call is live, the bot greets:", await card.locator(".theirs").last().textContent());
await shot("opener");
await waitState("listening", 30_000);
await shot("listening");

const reply = await firstSound(await speak("hello"), 30_000);
if (reply === null) fail("the bot never answered hello");
else log(`first sound ${reply} ms after he stopped talking`);
await shot("speaking");
await waitState("listening", 60_000);
log("hello:", transcript(await call()));

const settings = card.getByRole("button", { name: "Sound and voice" });
await settings.click();
if (await card.locator(".callrunning").count()) fail("How it's running was open before he opened it");
await card.getByRole("button", { name: "How it's running" }).click();
const running = await card.locator(".callrunning span").allTextContents();
const voice = running[0].split(" speaks")[0];
log("how it's running:", running.join(" | "));
await shot("running");
await settings.click();
await card.getByRole("button", { name: "Transcript", exact: true }).click();

const taskSaidAt = Date.now();
const heardTask = await firstSound(await speak("task"), 30_000);
log(`first sound after the request: ${heardTask} ms`);
await waitState("thinking", 30_000).catch(() => fail("never went to Thinking on the request"));
await shot("thinking");
let answered = null;
while (!answered && Date.now() - taskSaidAt < 180_000) {
  const s = await state();
  answered = s.bots[bot].items.find((i) => i.kind === "bot" && i.at > taskSaidAt);
  if (!answered) await page.waitForTimeout(300);
}
const wrote = await page.evaluate((ago) => performance.now() - ago, Date.now() - (answered?.at ?? Date.now()));
const result = await page
  .waitForFunction((after) => window.__speaker.loudAt > after && window.__speaker.loudAt, wrote, {
    timeout: 20_000,
    polling: 20,
  })
  .then((handle) => handle.jsonValue())
  .catch(() => null);
if (!answered || result === null) fail("the result of the reminder was never said");
else
  log(
    `the bot finished ${((answered.at - taskSaidAt) / 1000).toFixed(1)} s after he started asking, and he heard it ${Math.round(result - wrote)} ms later`,
  );
await shot("task");
await waitState("listening", 90_000).catch(() => fail("bot never finished speaking about the reminder"));
log("task:", transcript(await call()));

const before = (await call()).lines.length;
if ((await firstSound(await speak("count"), 60_000)) === null) fail("bot never started counting");
await page.waitForTimeout(3000);
await shot("long");
await speak("stop");
const overAt = await page.evaluate(() => performance.now());
await page.waitForTimeout(1500);
const lastSound = await page.evaluate(() => window.__speaker.loudAt);
if (lastSound - overAt > 1200) fail("talking over the bot didn't stop it");
else log(`talking over it: the last sound was ${Math.max(0, Math.round(lastSound - overAt))} ms after he started`);
await shot("interrupt");
if (!(await botLinesAfter(before + 2, /./, 60_000))) fail("no reply after the interruption");
await waitState("listening", 60_000).catch(() => {});
log("interrupt:", transcript(await call()));
const { gaps, dropped } = await page.evaluate(() => window.__speaker);
log(`sound: ${gaps} gaps, ${dropped} frames dropped`);

await card.getByRole("button", { name: "End call" }).click();
await page.locator(".callitem").last().waitFor();
await page.waitForTimeout(800);
const done = await call();
log("ended:", done.status, `${done.lines.length} lines`);
await page.locator(".callitem").last().getByRole("button", { name: "Transcript" }).click();
await page.waitForTimeout(500);
await shot("after");
const items = await state().then((s) =>
  s.bots[bot].items.filter((i) => i.at >= done.at && (i.kind === "user" || i.kind === "bot")),
);
log(
  "chat history:",
  items.map((i) => `${i.kind}${i.spoken ? " (spoken)" : ""}: ${i.text.slice(0, 80)}`),
);
const requests = items.filter((i) => i.kind === "user" && i.spoken && /lab report/i.test(i.text));
if (requests.length !== 1) fail(`his request reached the bot ${requests.length} times`);
await close();
if (pin && !process.exitCode) {
  if (voice !== "Codex") fail("Codex didn't speak on this call, so its version isn't checked");
  else {
    const codex = execFileSync("codex", ["--version"], { encoding: "utf8" }).trim().split(/\s+/).at(-1);
    writeFileSync(
      new URL("../../apps/server/src/harness/codex/codexRealtime.pin.json", import.meta.url),
      `${JSON.stringify({ codex }, null, 2)}\n`,
    );
    log(`pinned Codex ${codex}`);
  }
}
log(process.exitCode ? "failed" : "ok");
