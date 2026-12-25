import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ChatItemOf } from "@chitti/core/protocol";
import { checkChat } from "./chat-fixture.ts";

const TONE_HZ = 997;
const WORDS = "Go with HUD and Granola. For Granola say I use it every day, and keep it short.";
const WAVE = Array.from({ length: 40 }, (_, i) => Math.round((0.3 + 0.7 * Math.abs(Math.sin(i * 0.7))) * 100) / 100);

let written = Promise.withResolvers<void>();

await checkChat(
  "voice-recording",
  async ({ page, chitti, home, base, shot }) => {
    await page.addInitScript((hz) => {
      navigator.mediaDevices.getUserMedia = async (asked) => {
        (window as unknown as { asked: unknown }).asked = asked;
        const ctx = new AudioContext({ sampleRate: 48_000 });
        const tone = new OscillatorNode(ctx, { frequency: hz });
        const out = ctx.createMediaStreamDestination();
        tone.connect(new GainNode(ctx, { gain: 0.4 })).connect(out);
        tone.start();
        return out.stream;
      };
    }, TONE_HZ);
    await page.goto(`${base}/b/research`);
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const open = async () => {
      await button("Record a voice message").click();
      await button("Stop recording").waitFor();
    };
    await page
      .getByRole("button", { name: /^Call / })
      .last()
      .waitFor();
    await shot("message-box");

    await open();
    await button("Discard voice message").click();
    await page.getByRole("textbox", { name: /^Message/ }).waitFor();

    await open();
    await page.waitForTimeout(1500);
    await shot("recording");
    await button("Stop recording").click();
    await button("Keep recording").click();
    await page.waitForTimeout(2000);
    await button("Stop recording").click();
    await button("Play").click();
    await button("Pause").waitFor();
    await page.waitForFunction(() => {
      const sound = document.querySelector<HTMLAudioElement>(".vrec audio");
      return sound !== null && sound.currentTime > 1.6;
    });
    await shot("listening");
    const box = page.getByRole("textbox", { name: /^Message/ });
    const sending = page.locator(".unsent", { has: page.locator(".vnote.mine") });
    await button("Send voice message").click();
    await sending.getByText("Writing out the words…").waitFor({ timeout: 2000 });
    assert.equal(await box.inputValue(), "", "The message box is empty while the voice message goes");
    assert.equal(await page.locator(".compnote").count(), 0, "Progress shows in the chat, not over the box");
    await sending.getByRole("button", { name: "Play voice" }).click();
    await page.waitForFunction(
      () => (document.querySelector<HTMLAudioElement>(".unsent .vnote.mine audio")?.currentTime ?? 0) > 0.3,
    );
    await sending.getByRole("button", { name: "Pause voice" }).click();
    await shot("sending");
    await box.fill("Also book it");
    await button("Send").click();
    const mine = () =>
      chitti.log.state().bots.research!.items.filter((item): item is ChatItemOf<"user"> => item.kind === "user");
    for (let i = 0; i < 100 && mine().at(-1)?.text !== "Also book it"; i++) await Bun.sleep(50);
    assert.equal(mine().at(-1)?.text, "Also book it", "A text goes without waiting for the voice message");
    written.resolve();

    const sent = () => mine().findLast((item) => item.voiceNote);
    for (let i = 0; i < 100 && !sent(); i++) await Bun.sleep(50);
    const message = sent();
    assert(message, "The voice message was sent");
    assert.equal(message.text, WORDS);
    const { path } = message.voiceNote!;
    assert.deepEqual(message.attachments, [{ path }]);
    await sending.waitFor({ state: "detached" });
    const bubble = page.locator(".vnote.mine");
    await bubble.waitFor();
    await page.getByRole("textbox", { name: /^Message/ }).waitFor();
    assert.equal(await page.locator(".files.me .fc").filter({ hasText: "voice-" }).count(), 0);
    await button("Speed 1 times").click();
    await button("Speed 1.5 times").waitFor();
    await bubble.getByRole("button", { name: "Play voice" }).click();
    await bubble.getByRole("button", { name: "Pause voice" }).waitFor();
    await page.waitForFunction(
      () => (document.querySelector<HTMLAudioElement>(".vnote.mine audio")?.currentTime ?? 0) > 0.8,
    );
    await shot("sent");

    await page.route("**/api/bots/research/uploads", (route) => route.abort(), { times: 3 });
    await open();
    await page.waitForTimeout(500);
    await button("Send voice message").click();
    await sending.getByText("Not delivered. The recording didn't reach the Mac.").waitFor();
    await shot("not-delivered");
    await sending.getByRole("button", { name: "Send again" }).click();
    for (let i = 0; i < 100 && sent()?.id === message.id; i++) await Bun.sleep(50);
    assert.notEqual(sent()!.id, message.id, "Send again sends the same recording");
    await sending.waitFor({ state: "detached" });

    const asked = await page.evaluate(() => (window as unknown as { asked: MediaStreamConstraints }).asked);
    const { echoCancellation, noiseSuppression, autoGainControl } = asked.audio as MediaTrackConstraints;
    assert.deepEqual([echoCancellation, noiseSuppression, autoGainControl], [false, false, false]);
    const folder = join(home, "bots", "research");
    const file = join(folder, path);
    assert(existsSync(file), `${path} is in the bot's folder: ${readdirSync(folder)}`);
    const run = (cmd: string[]) => Bun.spawnSync(cmd, { stderr: "pipe" });
    const probe = JSON.parse(
      run(["ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", file]).stdout.toString(),
    );
    const [stream] = probe.streams;
    const volume = (filter: string) =>
      Number(
        /mean_volume: (-?[\d.]+)/.exec(
          run(["ffmpeg", "-i", file, "-af", `${filter}volumedetect`, "-f", "null", "-"]).stderr.toString(),
        )?.[1],
      );
    const whole = volume("");
    const rest = volume(`${`bandreject=f=${TONE_HZ}:width_type=q:w=1,`.repeat(4)}`);
    console.log(
      path,
      stream.codec_name,
      stream.sample_rate,
      probe.format.bit_rate,
      `tone ${whole} dB, rest ${rest} dB`,
    );
    assert.equal(Number(stream.sample_rate), 48_000);
    assert(whole > -16, "The level isn't turned down");
    assert(whole - rest > 30, "Almost nothing but the tone is in the file");
    assert(Number(probe.format.duration) > 3.2, "Both parts are in the file");
  },
  {
    with: () => {
      written = Promise.withResolvers();
      return {
        hearVoiceMessage: async () => {
          await written.promise;
          return { ms: 3500, wave: WAVE, words: WORDS };
        },
      };
    },
  },
);
