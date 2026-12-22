import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { ChatItemOf } from "@chitti/core/protocol";
import { type Browser, chromium, firefox } from "playwright-core";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { seedLab } from "../seed/lab.ts";
import { FakeVoice } from "./fakeVoice.ts";
import { LOUD, loudness } from "./pcm.logic.ts";
import { createVoices } from "./voices.ts";

const port = Number(process.env.PORT);
if (!port || port === 4870) throw new Error("Use the worktree PORT from setup.");
if (!process.env.CHITTI_HOME || process.env.CHITTI_HOME.includes("/.chitti/"))
  throw new Error("Use the worktree CHITTI_HOME from setup.");
const [onlyEngine, onlyWidth] = process.argv.slice(2);
const evidence = resolve(".agents/reports/call-view");
mkdirSync(evidence, { recursive: true });

const SAID = "Submit it now, and add the cover page from the same folder.";

class ScriptedVoice extends FakeVoice {
  private quiet: ReturnType<typeof setTimeout> | undefined;
  override async open(...args: Parameters<FakeVoice["open"]>) {
    const line = await super.open(...args);
    return {
      ...line,
      hear: (pcm: Int16Array) => {
        line.hear(pcm);
        if (loudness(pcm) < LOUD) return;
        if (!this.quiet) this.emit({ type: "caption", role: "you", text: "Submit it now, and add" });
        clearTimeout(this.quiet);
        this.quiet = setTimeout(() => {
          this.quiet = undefined;
          this.hears(SAID);
          this.emit({ type: "handoff", request: SAID });
        }, 500);
      },
    };
  }
}
const codex = new FakeVoice();
codex.out = { why: "is at its limit", until: Date.now() + 5 * 86_400_000 };
const voice = new ScriptedVoice("elevenlabs", "ElevenLabs");
voice.soundMs = 2_000;
const spare = new ScriptedVoice("spare", "Spare voice");
const app = createChitti({
  home: resolve(process.env.CHITTI_HOME, `call-view-proof-${Date.now()}-${port}`),
  toolsBaseUrl: `http://127.0.0.1:${port}`,
  harnesses: { codex: new FakeHarness("codex", 10), claude: new FakeHarness("claude", 10) },
  voices: createVoices(() => [codex, voice, spare]),
});
seedLab(app.log);
const server = startHttp({
  port,
  host: "127.0.0.1",
  webDist: resolve("apps/web/dist"),
  version: "call-view-proof",
  chitti: app,
  whoIs: trustLocal,
});
const web = `http://127.0.0.1:${port}`;

const fakeMic = () => {
  const ctx = new AudioContext();
  const tone = ctx.createOscillator();
  const gate = ctx.createGain();
  gate.gain.value = 0;
  tone.frequency.value = 180;
  const out = ctx.createMediaStreamDestination();
  tone.connect(gate).connect(out);
  tone.start();
  Object.assign(window, {
    __talk: (ms: number) => {
      gate.gain.setValueAtTime(0.5, ctx.currentTime);
      gate.gain.setValueAtTime(0, ctx.currentTime + ms / 1000);
    },
  });
  const mic = async () => {
    await ctx.resume();
    return out.stream;
  };
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = mic;
  else Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: mic } });
};

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(`FAILED: ${label}`);
  console.log(`ok: ${label}`);
}

async function drive(browser: Browser, engine: string, width: number, dark: boolean) {
  const tag = `${engine}-${width}-${dark ? "dark" : "light"}`;
  const phone = width < 600;
  const viewport = { width, height: phone ? 844 : 900 };
  const filmed = phone && !dark;
  const context = await browser.newContext({
    viewport,
    colorScheme: dark ? "dark" : "light",
    ...(filmed ? { recordVideo: { dir: `${evidence}/video-${engine}`, size: viewport } } : {}),
  });
  if (dark) await context.addInitScript(() => localStorage.setItem("chitti-theme", "dark"));
  await context.addInitScript(fakeMic);
  const page = await context.newPage();
  page.on("pageerror", (e) => console.log(`page error (${tag}):`, e.message));
  page.on("console", (m) => m.type() === "error" && console.log(`console (${tag}):`, m.text()));
  const shot = (name: string) => page.screenshot({ path: `${evidence}/${tag}-${name}.png` });
  const card = page.locator(".capsule");
  const button = (name: string | RegExp) => card.getByRole("button", { name, exact: true });
  const timer = card.getByRole("timer");
  const loud = (over: number) =>
    page.waitForFunction(
      (least) =>
        Number(document.querySelector<HTMLElement>(".callface > span")?.style.getPropertyValue("--level")) > least,
      over,
    );
  const quiet = () =>
    page.waitForFunction(
      () => Number(document.querySelector<HTMLElement>(".callface > span")?.style.getPropertyValue("--level")) < 0.01,
    );
  const go = (path: string) =>
    page.evaluate((to) => {
      history.pushState(null, "", to);
      dispatchEvent(new PopStateEvent("popstate"));
    }, path);
  const callsWith = (botId: string) =>
    app.log.state().bots[botId]!.items.filter((i): i is ChatItemOf<"call"> => i.kind === "call");

  await page.goto(`${web}/b/school`);
  const shownBefore = await page.locator(".callitem").count();
  await card.waitFor();
  const resting = (await card.boundingBox())!;
  await shot("0-resting");
  const entry = page.getByRole("textbox", { name: "Message school" });
  await entry.fill("Hi");
  await page.getByRole("button", { name: "Send", exact: true }).waitFor();
  check(
    (await page.getByRole("button", { name: "Call school" }).count()) === 0,
    `${tag}: with text the button is Send`,
  );
  await entry.fill("");
  const widths = page.evaluate(async () => {
    const el = document.querySelector(".capsule")!;
    const seen = new Set<number>();
    const from = performance.now();
    while (performance.now() - from < 1500) {
      seen.add(Math.round(el.getBoundingClientRect().width));
      await new Promise(requestAnimationFrame);
    }
    return seen.size;
  });
  await page.getByRole("button", { name: "Call school", exact: true }).click();
  await timer.waitFor({ timeout: 8000 }).catch(async (error) => {
    await shot("stuck");
    console.log(await page.locator("body").textContent());
    throw error;
  });
  check((await widths) > 5, `${tag}: the capsule grows into the call card in steps`);
  const grown = (await card.boundingBox())!;
  check(
    grown.width > resting.width && Math.abs(grown.x + grown.width / 2 - resting.x - resting.width / 2) < 2,
    `${tag}: it stays centred (${resting.width}x${resting.height} to ${grown.width}x${grown.height})`,
  );
  check(
    await page.locator(".hd").getByRole("button", { name: "See school's screen" }).isVisible(),
    `${tag}: Screen stays in reach`,
  );
  await shot("1-call");
  check((await page.locator(".callitem").count()) === shownBefore, `${tag}: the chat has no call bubble yet`);
  await button("Transcript").click();
  await card.getByText("Hey, it's school.").waitFor();
  await page.evaluate(() => (window as unknown as { __talk: (ms: number) => void }).__talk(1500));
  await page.locator(".callwave i.you").first().waitFor({ state: "attached" });
  check(true, `${tag}: the wave turns green while he talks`);
  await card.getByText("Submit it now, and add", { exact: false }).waitFor();
  await card.locator(".mine", { hasText: SAID }).waitFor();
  check(true, `${tag}: his words show while he talks and stay in the transcript`);
  await page.locator(".callwave.speaking").waitFor({ timeout: 10_000 });
  await loud(0.2);
  check(true, `${tag}: the bot's reply plays`);
  await shot("2-talking");

  check((await card.getByText(/limit until|ElevenLabs/).count()) === 0, `${tag}: which voice is on stays hidden`);
  await button("Sound and voice").click();
  await card.getByRole("region", { name: "Sound and voice" }).waitFor();
  check((await card.getByText(/limit until|ElevenLabs/).count()) === 0, `${tag}: and settings open with it folded`);
  await button("How it's running").click();
  await card.getByText(/^ElevenLabs speaks/).waitFor();
  await card.getByText(/^Codex is at its limit until/).waitFor();
  await page.waitForTimeout(300);
  await shot("3-running");
  await button("Sound and voice").click();
  await button("Transcript").click();

  voice.speaks("Here is something long.");
  await loud(0.2);
  await button("Stop talking").click({ trial: true });
  const cutAt = Date.now();
  await button("Stop talking").click();
  await quiet();
  check(Date.now() - cutAt < 500, `${tag}: a tap on the bars silences it in ${Date.now() - cutAt} ms`);
  voice.dies("stopped answering");
  await card.getByText("The line dropped. You're still on.").waitFor();
  await shot("4-switched");
  await button("Sound and voice").click();
  await button("How it's running").click();
  await card.getByText(/^Spare voice speaks/).waitFor();
  check(true, `${tag}: another voice takes over in the same call`);
  await button("Sound and voice").click();

  await button("Transcript").click();
  await card.locator(".calllines").waitFor();
  await page.keyboard.press("Escape");
  await card.locator(".calllines").waitFor({ state: "detached" });
  check(await timer.isVisible(), `${tag}: Escape folds the transcript, and the call goes on`);
  await button("Transcript").focus();
  await page.keyboard.press("m");
  check((await button("Mute").getAttribute("aria-pressed")) === "true", `${tag}: M mutes`);
  await page.waitForTimeout(300);
  await shot("5-muted");
  await page.keyboard.press("m");
  check((await button("Mute").getAttribute("aria-pressed")) === "false", `${tag}: M again unmutes`);

  await go("/b/inbox");
  const back = page.getByRole("button", { name: /school · .*Return to call/ });
  await back.waitFor();
  await shot("6-elsewhere");
  await back.click();
  await timer.waitFor();
  check(page.url().endsWith("/b/school"), `${tag}: the green pill returns to the call`);
  await go("/b/inbox");
  await page.getByRole("button", { name: "Call inbox", exact: true }).click();
  await card.getByText("You're on a call with school. End it and call inbox?").waitFor();
  await page.waitForTimeout(300);
  await shot("7-second");
  await button("Stay").click();
  check(callsWith("school").at(-1)?.status === "live", `${tag}: Stay keeps the call`);
  await page.getByRole("button", { name: "Call inbox", exact: true }).click();
  await button("End and call").click();
  await page.getByRole("region", { name: "Call with inbox" }).getByRole("timer").waitFor();
  check(callsWith("school").at(-1)?.status === "ended", `${tag}: End and call hangs up the first one`);
  await button("End call").click();
  await timer.waitFor({ state: "detached" });
  await page.waitForFunction((h) => document.querySelector(".capsule")!.clientHeight === h, resting.height, {
    timeout: 3000,
  });
  check(true, `${tag}: the card shrinks back to the capsule`);
  check(callsWith("inbox").at(-1)?.status === "ended", `${tag}: the red X ends the call on the server`);

  await go("/b/school");
  const after = page.locator(".callitem").last();
  await after.getByText("Voice call", { exact: true }).waitFor();
  check(
    (await page.locator(".callitem").count()) === shownBefore + 1,
    `${tag}: one Voice call card is left in the chat`,
  );
  await after.getByRole("button", { name: "Transcript" }).click();
  await after.locator(".mine", { hasText: SAID }).waitFor();
  await after.scrollIntoViewIfNeeded();
  await shot("8-after");

  if (!phone && !dark) {
    const grant = await page.evaluateHandle(() => {
      const stream = new AudioContext().createMediaStreamDestination().stream;
      let allow: () => void;
      navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => (allow = () => resolve(stream)));
      return async () => {
        allow();
        await Promise.resolve();
        return stream.getAudioTracks()[0]?.readyState;
      };
    });
    await page.getByRole("button", { name: "Call school", exact: true }).click();
    await button("End call").click();
    check((await grant.evaluate((allow) => allow())) === "ended", `${tag}: a late microphone grant stops after End`);
  }
  const video = filmed ? await page.video()?.path() : null;
  await context.close();
  if (video)
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", video, `${evidence}/${engine}-call.mp4`]);
}

try {
  for (const [engine, launch] of [
    ["chromium", () => chromium.launch({ channel: "chrome", headless: true })],
    ["firefox", () => firefox.launch({ headless: true, firefoxUserPrefs: { "media.autoplay.default": 0 } })],
  ] as const) {
    if (onlyEngine && engine !== onlyEngine) continue;
    const browser = await launch();
    for (const width of onlyWidth ? [Number(onlyWidth)] : [390, 1440])
      for (const dark of [false, true]) await drive(browser, engine, width, dark);
    await browser.close();
  }
  console.log(`evidence in ${evidence}`);
} finally {
  server.stop(true);
  await app.close();
}
