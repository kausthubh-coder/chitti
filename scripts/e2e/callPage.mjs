import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";

export async function openCallPage({ say: SAY, dir, width, dark, log }) {
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(SAY)) {
    const wav = `${dir}${name}.wav`;
    if (existsSync(wav)) continue;
    execFileSync("say", ["-o", `${dir}${name}.aiff`, text]);
    execFileSync("ffmpeg", [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      `${dir}${name}.aiff`,
      "-ar",
      "48000",
      "-ac",
      "1",
      wav,
    ]);
  }
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  const context = await browser.newContext({
    viewport: { width, height: width < 600 ? 844 : 900 },
    colorScheme: dark ? "dark" : "light",
    permissions: ["microphone"],
    recordVideo: process.env.VIDEO ? { dir, size: { width, height: width < 600 ? 844 : 900 } } : undefined,
  });
  for (const name of Object.keys(SAY))
    await context.route(`**/__${name}.wav`, (route) =>
      route.fulfill({ body: readFileSync(`${dir}${name}.wav`), contentType: "audio/wav" }),
    );
  if (dark) await context.addInitScript(() => localStorage.setItem("chitti-theme", "dark"));
  await context.addInitScript(() => {
    const ctx = new AudioContext({ sampleRate: 48000 });
    const dest = ctx.createMediaStreamDestination();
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
      return dest.stream.clone();
    };
    const Node = window.AudioWorkletNode;
    window.__speaker = { level: 0, gaps: 0, dropped: 0, loudAt: 0 };
    window.AudioWorkletNode = class extends Node {
      constructor(context, name, options) {
        super(context, name, options);
        if (name !== "call-speaker") return;
        this.port.addEventListener("message", ({ data }) => {
          Object.assign(window.__speaker, data, data.level > 0.012 ? { loudAt: performance.now() } : {});
        });
      }
    };
  });
  const page = await context.newPage();
  page.on("console", (m) => m.type() === "error" && log("console error:", m.text()));
  const speak = async (name) => {
    const seconds = await page.evaluate((u) => window.__speak(u), `/__${name}.wav`);
    log(`said "${SAY[name]}" (${seconds.toFixed(1)} s)`);
    return seconds;
  };
  const firstSound = async (seconds, ms) => {
    const from = await page.evaluate((length) => performance.now() + length * 1000, seconds);
    const at = await page
      .waitForFunction((after) => window.__speaker.loudAt > after && window.__speaker.loudAt, from, {
        timeout: seconds * 1000 + ms,
        polling: 20,
      })
      .then((handle) => handle.jsonValue())
      .catch(() => null);
    return at === null ? null : Math.round(at - from);
  };
  return { page, speak, firstSound, close: () => context.close().then(() => browser.close()) };
}
