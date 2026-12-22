import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { type Browser, chromium, firefox } from "playwright-core";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { seedLab } from "../seed/lab.ts";

const port = Number(process.env.PORT);
if (!port || port === 4870) throw new Error("Use the worktree PORT from setup.");
if (!process.env.CHITTI_HOME || process.env.CHITTI_HOME.includes("/.chitti/"))
  throw new Error("Use the worktree CHITTI_HOME from setup.");
const evidence = resolve(".agents/reports/voice-note");
mkdirSync(evidence, { recursive: true });

const WORDS =
  "Good morning. You have two things today. Your econ problem set is due at 11:59 PM, and I already checked it against the rubric. Your dentist appointment is at half past three, so leave by ten past. Nothing else needs you.";

const app = createChitti({
  home: resolve(process.env.CHITTI_HOME, `voice-note-proof-${Date.now()}`),
  toolsBaseUrl: `http://127.0.0.1:${port}`,
  harnesses: { codex: new FakeHarness("codex", 10), claude: new FakeHarness("claude", 10) },
});
seedLab(app.log);
const server = startHttp({
  port,
  host: "127.0.0.1",
  webDist: resolve("apps/web/dist"),
  version: "voice-note-proof",
  chitti: app,
  whoIs: trustLocal,
});

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(`FAILED: ${label}`);
  console.log(`ok: ${label}`);
}

async function sendNote() {
  const { url, token } = app.gateway.endpoint("research", "manager");
  const response = await app.gateway.handle(
    new Request(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "send_voice_note", arguments: { words: WORDS } },
      }),
    }),
  );
  return ((await response.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
}

async function drive(browser: Browser, engine: string, width: number, dark: boolean) {
  const tag = `${engine}-${width}-${dark ? "dark" : "light"}`;
  const context = await browser.newContext({
    viewport: { width, height: width < 600 ? 844 : 900 },
    colorScheme: dark ? "dark" : "light",
  });
  if (dark) await context.addInitScript(() => localStorage.setItem("chitti-theme", "dark"));
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`page error (${tag}):`, e.message));
  await page.goto(`http://127.0.0.1:${port}/b/research`);
  const note = page.locator(".vnote").last();
  await note.scrollIntoViewIfNeeded();
  const length = await note.locator(".vtime").textContent();
  check(/^0:1\d$/.test(length ?? ""), `${tag}: the note shows its length (${length})`);
  check((await note.getByText("Good morning.").count()) === 0, `${tag}: its words are folded`);
  await page.screenshot({ path: `${evidence}/${tag}-1-new.png` });
  const sound = () => note.locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime);
  await note.getByRole("button", { name: "Play voice note" }).click();
  await page.waitForFunction(() => document.querySelector<HTMLAudioElement>(".vnote audio")!.currentTime > 0.8);
  check((await note.locator(".vwave .on").count()) > 0, `${tag}: it plays and the wave fills`);
  const slider = note.getByRole("slider", { name: "Position in the voice note" });
  const box = (await slider.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height / 2);
  await page.waitForFunction(() => document.querySelector<HTMLAudioElement>(".vnote audio")!.currentTime > 8);
  check(true, `${tag}: a click on the wave jumps there and keeps playing`);
  await note.getByRole("button", { name: "Pause voice note" }).click();
  const paused = await sound();
  await page.waitForTimeout(300);
  check((await sound()) === paused, `${tag}: Pause holds it at ${paused.toFixed(1)} s`);
  await note.getByRole("button", { name: "Show the words" }).click();
  await note.getByText("Good morning.").waitFor();
  await page.screenshot({ path: `${evidence}/${tag}-2-words.png` });
  await slider.press("End");
  await note.getByRole("button", { name: "Play voice note" }).click();
  await page.waitForFunction(() => document.querySelector<HTMLAudioElement>(".vnote audio")!.currentTime === 0);
  check((await note.locator(".vtime").textContent()) === length, `${tag}: at the end it goes back to the start`);
  await context.close();
}

try {
  const from = Date.now();
  console.log(await sendNote(), `made in ${((Date.now() - from) / 1000).toFixed(1)} s`);
  await Promise.all(
    (
      [
        ["chromium", chromium.launch({ channel: "chrome", headless: true })],
        ["firefox", firefox.launch({ headless: true })],
      ] as const
    ).map(async ([engine, launched]) => {
      const browser = await launched;
      await Promise.all(
        [390, 1440].flatMap((width) => [false, true].map((dark) => drive(browser, engine, width, dark))),
      );
      await browser.close();
    }),
  );
  console.log(`evidence in ${evidence}`);
} finally {
  server.stop(true);
  await app.close();
}
