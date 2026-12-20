import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { type Browser, chromium, firefox } from "playwright-core";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { seedLab } from "../seed/lab.ts";
import { FakeVoice } from "./fakeVoice.ts";
import type { VoiceEvent } from "./voice.ts";

const port = Number(process.env.PORT);
if (!port || port === 4870) throw new Error("Use the worktree PORT from setup.");
if (!process.env.CHITTI_HOME || process.env.CHITTI_HOME.includes("/.chitti/"))
  throw new Error("Use the worktree CHITTI_HOME from setup.");
const evidence = resolve(".agents/reports/call-view");
mkdirSync(evidence, { recursive: true });

class ScriptedVoice extends FakeVoice {
  say: ((event: VoiceEvent) => void) | null = null;
  override async start(...args: Parameters<FakeVoice["start"]>) {
    this.say = args[1];
    return super.start(...args);
  }
}
const voice = new ScriptedVoice();
const app = createChitti({
  home: resolve(process.env.CHITTI_HOME, `call-view-proof-${Date.now()}`),
  toolsBaseUrl: `http://127.0.0.1:${port}`,
  harnesses: { codex: new FakeHarness("codex", 10), claude: new FakeHarness("claude", 10) },
  voice,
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

const fakeCall = () => {
  const ctx = new AudioContext();
  const voiceTone = ctx.createOscillator();
  const swell = ctx.createGain();
  const wobble = ctx.createOscillator();
  const depth = ctx.createGain();
  wobble.frequency.value = 3;
  depth.gain.value = 0.5;
  wobble.connect(depth).connect(swell.gain);
  swell.gain.value = 0.5;
  voiceTone.frequency.value = 180;
  const out = ctx.createMediaStreamDestination();
  voiceTone.connect(swell).connect(out);
  voiceTone.start();
  wobble.start();
  class FakePeer extends EventTarget {
    connectionState = "new";
    iceGatheringState = "complete";
    localDescription: RTCSessionDescriptionInit | null = null;
    onconnectionstatechange: (() => void) | null = null;
    ontrack: ((event: { streams: MediaStream[]; track: MediaStreamTrack }) => void) | null = null;
    addTrack() {}
    createDataChannel() {
      return {};
    }
    async createOffer() {
      return { type: "offer", sdp: "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\ns=fake\r\n" };
    }
    async setLocalDescription(d: RTCSessionDescriptionInit) {
      this.localDescription = d;
    }
    async setRemoteDescription() {
      setTimeout(() => {
        ctx.resume();
        this.ontrack?.({ streams: [out.stream], track: out.stream.getAudioTracks()[0]! });
        this.connectionState = "connected";
        this.onconnectionstatechange?.();
      }, 150);
    }
    close() {}
  }
  Object.assign(window, { RTCPeerConnection: FakePeer });
  const mic = async () => new MediaStream();
  if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = mic;
  else Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia: mic } });
};

function check(value: unknown, label: string): asserts value {
  if (!value) throw new Error(`FAILED: ${label}`);
  console.log(`ok: ${label}`);
}

function motionFrames(video: string, name: string, at: number) {
  const times = [0, 0.08, 0.16, 0.24, 0.36, 0.5];
  const frames = times.map((t) => `${evidence}/${name}-${Math.round(t * 1000)}ms.png`);
  for (const [i, t] of times.entries())
    execFileSync("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-ss",
      String(at + t),
      "-i",
      video,
      "-frames:v",
      "1",
      frames[i]!,
    ]);
  execFileSync("ffmpeg", [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    ...frames.flatMap((f) => ["-i", f]),
    "-filter_complex",
    `${frames.map((_, i) => `[${i}]`).join("")}hstack=inputs=${frames.length}`,
    `${evidence}/${name}-frames.png`,
  ]);
}

async function drive(browser: Browser, engine: string, width: number, dark: boolean) {
  const tag = `${engine}-${width}-${dark ? "dark" : "light"}`;
  const viewport = { width, height: width < 600 ? 844 : 900 };
  const filmed = width === 390 && !dark;
  const context = await browser.newContext({
    viewport,
    colorScheme: dark ? "dark" : "light",
    ...(filmed ? { recordVideo: { dir: `${evidence}/video-${engine}`, size: viewport } } : {}),
  });
  if (dark) await context.addInitScript(() => localStorage.setItem("chitti-theme", "dark"));
  await context.addInitScript(fakeCall);
  const page = await context.newPage();
  const filmStart = Date.now();
  const marks: Record<string, number> = {};
  const mark = (name: string) => (marks[name] = (Date.now() - filmStart) / 1000);
  page.on("pageerror", (e) => console.log(`page error (${tag}):`, e.message));
  page.on("console", (m) => m.type() === "error" && console.log(`console (${tag}):`, m.text()));
  await page.goto(`${web}/b/school`);
  await page.getByRole("button", { name: "Call school", exact: true }).click();
  const full = page.getByRole("dialog", { name: "Call with school" });
  await full.waitFor();
  await page
    .waitForFunction(() => /\d+:\d\d/.test(document.querySelector('[role="dialog"]')?.textContent ?? ""), null, {
      timeout: 8000,
    })
    .catch(async (error) => {
      await page.screenshot({ path: `${evidence}/${tag}-stuck.png` });
      console.log(await page.locator("body").textContent());
      throw error;
    });
  check(true, `${tag}: a new call opens full screen and goes live`);
  voice.say?.({
    type: "said",
    role: "bot",
    text: "Quick one: the deadline moved to Friday. All five answers are done. Submit now or wait?",
  });
  voice.say?.({ type: "said", role: "you", text: "Submit it now, and add the cover page from the same folder." });
  voice.say?.({ type: "step", step: { kind: "browse", title: "Opening Econ 201 on Moodle" } });
  voice.say?.({ type: "caption", role: "bot", text: "Got it, adding the cover page. Approve the submit when" });
  await page.getByText("Got it, adding the cover page").first().waitFor();
  await page.waitForTimeout(1200);
  check(
    await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Call with school"),
    `${tag}: focus moves into the call`,
  );
  await page.screenshot({ path: `${evidence}/${tag}-1-full.png` });

  mark("minimize");
  await page.keyboard.press("Escape");
  const strip = page.getByRole("region", { name: "Call with school" });
  await strip.waitFor();
  await full.waitFor({ state: "detached" });
  await page.waitForTimeout(300);
  check(true, `${tag}: Escape minimizes the call into the chat`);
  check(
    await strip.evaluate((el) => {
      const row = el.closest(".comp")?.querySelector(".row");
      if (!row) return false;
      const box = el.getBoundingClientRect();
      const input = row.getBoundingClientRect();
      return (
        box.bottom <= input.top &&
        box.top >= 0 &&
        input.bottom <= window.innerHeight &&
        box.left >= 0 &&
        box.right <= window.innerWidth
      );
    }),
    `${tag}: the live call is visible above the composer`,
  );
  check(
    await page.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Full screen call"),
    `${tag}: focus lands on the strip's full screen button`,
  );
  check(await page.getByText("Got it, adding the cover page").first().isVisible(), `${tag}: captions stay in the chat`);
  await page.keyboard.press("m");
  check(
    (await strip.getByRole("button", { name: "Mute" }).getAttribute("aria-pressed")) === "true",
    `${tag}: M mutes from the strip`,
  );
  await page.screenshot({ path: `${evidence}/${tag}-2-chat-muted.png` });
  await page.keyboard.press("m");
  check(
    (await strip.getByRole("button", { name: "Mute" }).getAttribute("aria-pressed")) === "false",
    `${tag}: M again unmutes`,
  );
  await page.screenshot({ path: `${evidence}/${tag}-2-chat.png` });

  if (width < 600) {
    const name = await page.getByRole("button", { name: "school: details" }).locator(".names").boundingBox();
    check(!!name && name.y >= 0, `${tag}: the minimized call keeps the whole bot name visible`);
  }
  const message = page.getByRole("textbox", { name: "Message school", exact: true });
  await message.fill("One\nTwo\nThree\nFour");
  const draftBox = await message.boundingBox();
  const bar = await strip.boundingBox();
  check(
    !!draftBox && !!bar && bar.y >= 0 && bar.y + bar.height <= draftBox.y,
    `${tag}: a multiline draft keeps the call above the message`,
  );
  await message.fill("");
  mark("expand");
  await strip.getByRole("button", { name: "Full screen call" }).click();
  await full.waitFor();
  await page.waitForTimeout(800);
  check(true, `${tag}: the strip opens the call full screen again`);
  await page.getByRole("button", { name: "Show the chat" }).click();
  await strip.waitFor();
  await full.waitFor({ state: "detached" });
  check(true, `${tag}: Chat on the full screen also minimizes`);

  await page.evaluate(() => {
    history.pushState(null, "", "/b/inbox");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  const back = page.getByRole("button", { name: /school · .*Return to call/ });
  await back.waitFor();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${evidence}/${tag}-3-elsewhere.png` });
  check(true, `${tag}: another chat shows a bar back to the call`);
  await back.click();
  await full.waitFor();
  check(page.url().endsWith("/b/school"), `${tag}: the bar returns to the call full screen`);

  await page.keyboard.press("Escape");
  await full.waitFor({ state: "detached" });
  await strip.getByRole("button", { name: "End call" }).click();
  await page.locator(".callitem").last().waitFor();
  await strip.waitFor({ state: "detached" });
  check(true, `${tag}: End in the strip hangs up`);
  const items = app.log.state().bots.school!.items.filter((i) => i.kind === "call");
  check(items.at(-1)?.kind === "call" && items.at(-1)?.status === "ended", `${tag}: the server shows the call ended`);
  if (width === 1440 && !dark) {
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
    await full.getByRole("button", { name: "End call" }).click();
    check((await grant.evaluate((allow) => allow())) === "ended", `${tag}: a late microphone grant stops after End`);
  }
  const video = filmed ? await page.video()?.path() : null;
  await context.close();
  if (video) {
    motionFrames(video, `${engine}-minimize`, marks.minimize!);
    motionFrames(video, `${engine}-expand`, marks.expand!);
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", video, `${evidence}/${engine}-call.mp4`]);
  }
}

try {
  for (const [engine, launch] of [
    ["chromium", () => chromium.launch({ channel: "chrome", headless: true })],
    ["firefox", () => firefox.launch({ headless: true, firefoxUserPrefs: { "media.autoplay.default": 0 } })],
  ] as const) {
    const browser = await launch();
    for (const width of [390, 1440]) for (const dark of [false, true]) await drive(browser, engine, width, dark);
    await browser.close();
  }
  console.log(`evidence in ${evidence}`);
} finally {
  server.stop(true);
  await app.close();
}
