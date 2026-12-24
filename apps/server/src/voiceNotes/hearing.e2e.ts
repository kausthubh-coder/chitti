import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hearOnThisMac } from "./hearing.ts";

const folder = mkdtempSync(join(tmpdir(), "chitti-hear-"));
const file = (name: string) => join(folder, name);
const run = (...command: string[]) => assert.equal(Bun.spawnSync(command).exitCode, 0, command.join(" "));
const hear = async (name: string, hint: string) => {
  const from = performance.now();
  const heard = await hearOnThisMac(file(name), hint, AbortSignal.timeout(60_000));
  console.log(`${name}: ${heard.ms} ms of sound in ${Math.round(performance.now() - from)} ms: ${heard.words}`);
  return heard;
};

try {
  run("say", "-o", file("said.aiff"), "Go with HUD and Granola. Keep it short, and leave Mobbin until Friday.");
  for (const [name, codec] of [
    ["said.m4a", "aac"],
    ["said.ogg", "libopus"],
    ["said.weba", "libopus"],
  ] as const)
    run(
      "ffmpeg",
      "-v",
      "error",
      "-i",
      file("said.aiff"),
      "-c:a",
      codec,
      "-f",
      name.endsWith("m4a") ? "mp4" : name.endsWith("ogg") ? "ogg" : "webm",
      file(name),
    );
  run("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", "3", file("quiet.m4a"));
  for (const name of ["said.m4a", "said.ogg", "said.weba"]) {
    const { words, wave, ms } = await hear(name, "Chitti, Kausthubh, Outreach. I found HUD, Granola and Mobbin.");
    assert.match(words, /HUD and Granola\b.*short.*Mobbin until Friday/i);
    assert.equal(wave.length, 40);
    assert(ms > 3000);
  }
  assert.equal((await hear("quiet.m4a", "Chitti")).words, "");
  await assert.rejects(hearOnThisMac(file("gone.m4a"), "", AbortSignal.timeout(5000)));
} finally {
  rmSync(folder, { recursive: true, force: true });
}
