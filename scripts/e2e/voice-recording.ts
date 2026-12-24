import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ChatItemOf } from "@chitti/core/protocol";
import { checkChat } from "./chat-fixture.ts";

const TONE_HZ = 997;

await checkChat("voice-recording", async ({ page, chitti, home, base, shot }) => {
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
    await button("Add").click();
    await button("Record your voice").click();
    await button("Stop recording").waitFor();
  };

  await open();
  await button("Discard recording").click();
  await page.getByRole("textbox", { name: /^Message/ }).waitFor();

  await open();
  await page.waitForTimeout(1200);
  await button("Stop recording").click();
  await button("Record again").click();
  await page.waitForTimeout(2600);
  await shot("recording");
  await button("Stop recording").click();
  await button("Play recording").click();
  await button("Pause recording").waitFor();
  await shot("listening");
  await button("Add recording").click();
  await page.getByRole("button", { name: /^Remove voice-/ }).waitFor();
  await shot("attached");
  await button("Send").click();

  const sent = () =>
    chitti.log
      .state()
      .bots.research!.items.filter((item): item is ChatItemOf<"user"> => item.kind === "user")
      .at(-1)?.attachments?.[0]?.path;
  for (let i = 0; i < 80 && !sent()?.includes("voice-"); i++) await Bun.sleep(50);
  const path = sent();
  assert(path, "The recording was sent");
  await page.locator(".files.me .fc").last().waitFor();
  await shot("sent");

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
  console.log(path, stream.codec_name, stream.sample_rate, probe.format.bit_rate, `tone ${whole} dB, rest ${rest} dB`);
  assert.equal(Number(stream.sample_rate), 48_000);
  assert(whole > -16, "The level isn't turned down");
  assert(whole - rest > 30, "Almost nothing but the tone is in the file");
});
