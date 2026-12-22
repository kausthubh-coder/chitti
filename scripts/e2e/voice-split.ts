import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createChitti } from "../../apps/server/src/app.ts";
import { elevenLabsKey } from "../../apps/server/src/calls/elevenLabsKey.ts";
import { elevenLabsVoice } from "../../apps/server/src/calls/elevenLabsVoice.ts";
import { fromBytes, LOUD, loudness, samplesIn } from "../../apps/server/src/calls/pcm.logic.ts";
import { createVoices } from "../../apps/server/src/calls/voices.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { keychainSecret } from "../../apps/server/src/logins/keychain.ts";

const REQUESTS = [
  { first: "Email Priya that I'm late", rest: "and ask her to save me a seat.", needs: ["priya", "late", "seat"] },
  {
    first: "Remind me to call the dentist tomorrow",
    rest: "actually, make that Friday.",
    needs: ["dentist", "friday"],
  },
  { first: "Look up flights to Denver", rest: "for the second week of January.", needs: ["denver", "january"] },
];
const [name = "now", pausesArg = "400,700,1000,1500", atOnce = "4", only] = process.argv.slice(2);
const pauses = pausesArg.split(",").map(Number);
const dir = resolve(".verify/voice-turns");
mkdirSync(dir, { recursive: true });
const FRAME_MS = 20;
const size = samplesIn(FRAME_MS);

function recorded(text: string): Int16Array {
  const file = `${dir}/${Bun.hash(text).toString(36)}.wav`;
  if (!existsSync(file)) execFileSync("say", ["-v", "Samantha", "-o", file, "--data-format=LEI16@24000", text]);
  const bytes = readFileSync(file);
  const pcm = fromBytes(bytes.subarray(bytes.indexOf("data") + 8));
  let from = 0;
  let to = pcm.length;
  while (from + size < to && loudness(pcm.subarray(from, from + size)) < LOUD) from += size;
  while (to - size > from && loudness(pcm.subarray(to - size, to)) < LOUD) to -= size;
  return pcm.slice(from, to);
}

class SlowManager extends FakeHarness {
  readonly got: string[] = [];
  override run(...args: Parameters<FakeHarness["run"]>) {
    this.got.push(args[0].text);
    return super.run(...args);
  }
  override steer(...args: Parameters<FakeHarness["steer"]>) {
    this.got.push(args[1]);
    return super.steer(...args);
  }
}

async function until(check: () => unknown, ms: number) {
  const limit = performance.now() + ms;
  while (!check() && performance.now() < limit) await Bun.sleep(10);
  return !!check();
}

const secret = keychainSecret("chitti-elevenlabs-dev", "Chitti ElevenLabs key");
const voice = elevenLabsVoice(secret);

async function pausesInside({ first, rest, needs }: (typeof REQUESTS)[number], pauseMs: number) {
  const home = mkdtempSync(join(tmpdir(), "chitti-split-"));
  const manager = new SlowManager("claude", 60_000);
  const chitti = createChitti({
    home,
    toolsBaseUrl: "http://127.0.0.1:1",
    harnesses: { codex: new FakeHarness("codex", 5), claude: manager },
    voices: createVoices(() => [voice]),
    callKey: elevenLabsKey(secret),
  });
  chitti.dispatch(crypto.randomUUID(), {
    type: "bot.create",
    id: "errands",
    job: "Runs errands: email, reminders and travel.",
    apps: [],
  });
  const started = Date.now();
  const opened = await chitti.call("errands");
  if (!opened.ok) throw new Error(opened.error);
  const sounds: number[] = [];
  const line = chitti.joinCall(opened.callId, {
    audio(pcm, position) {
      if (loudness(pcm) >= LOUD) sounds.push(performance.now());
      line?.played(position);
    },
    event() {},
  });
  if (!line) throw new Error("the call isn't live");
  let speech = new Int16Array(0);
  let at = 0;
  let running = true;
  const feeding = (async () => {
    const from = performance.now();
    for (let frame = 0; running; frame++) {
      const wait = from + frame * FRAME_MS - performance.now();
      if (wait > 0) await Bun.sleep(wait);
      if (at < speech.length) {
        line.hear(speech.subarray(at, at + size));
        at += size;
      } else line.hear(Int16Array.from({ length: size }, () => Math.round((Math.random() - 0.5) * 60)));
    }
  })();
  const says = async (text: string) => {
    speech = new Int16Array(recorded(text));
    at = 0;
    while (at < speech.length) await Bun.sleep(5);
    return performance.now();
  };
  await until(() => sounds.length && performance.now() - sounds.at(-1)! > 500, 6_000);
  const pausedAt = await says(first);
  await Bun.sleep(pauseMs);
  const resumedAt = performance.now();
  const endedAt = await says(rest);
  await until(() => sounds.some((sound) => sound > endedAt + 100) && performance.now() - sounds.at(-1)! > 600, 5_000);
  await until(() => manager.got.length, 3_000);
  await Bun.sleep(1_200);
  running = false;
  await feeding;
  const transcript = chitti.log
    .since(0)
    .flatMap((event) => (event.type === "call.said" ? [`${event.role === "you" ? "He" : "Bot"}: ${event.text}`] : []))
    .slice(1);
  const got = manager.got.map((text) =>
    text.slice(text.indexOf("[Call]")).split("\n").slice(2).filter(Boolean).join(" / "),
  );
  chitti.dispatch(crypto.randomUUID(), { type: "call.end", botId: "errands", callId: opened.callId });
  const seconds = Math.round((Date.now() - started) / 1000);
  appendFileSync(`${dir}/seconds.log`, `${new Date().toISOString()} split-${name} ${seconds}\n`);
  const late = manager.got.length > got.length ? " +1 at hangup" : "";
  await chitti.close();
  rmSync(home, { recursive: true, force: true });
  const early = sounds.find((sound) => sound > pausedAt && sound < resumedAt);
  const answer = sounds.find((sound) => sound > endedAt);
  const all = got.join(" ").toLowerCase();
  const whole = needs.every((word) => all.includes(word));
  return {
    first,
    pauseMs,
    early: early ? Math.round(early - pausedAt) : null,
    answer: answer ? Math.round(answer - endedAt) : null,
    sent: got.length,
    whole,
    text: [
      `"${first}" + ${pauseMs} ms: sound before he resumed ${early ? `yes, ${Math.round(early - pausedAt)} ms` : "no"}, answered in ${answer ? Math.round(answer - endedAt) : "-"} ms, sent ${got.length}${late}, ${whole ? "whole" : "MISSING A PART"}, ${seconds} s`,
      ...transcript.map((said) => `    ${said}`),
      ...got.map((message) => `    -> ${message}`),
    ].join("\n"),
  };
}

const cases = REQUESTS.filter((_, i) => !only || only.split(",").includes(String(i))).flatMap((request) =>
  pauses.map((pauseMs) => ({ request, pauseMs })),
);
await voice.blocked();
const results: Awaited<ReturnType<typeof pausesInside>>[] = [];
await Promise.all(
  Array.from({ length: Number(atOnce) }, async () => {
    for (let next = cases.shift(); next; next = cases.shift())
      results.push(await pausesInside(next.request, next.pauseMs));
  }),
);
results.sort((a, b) => a.first.localeCompare(b.first) || a.pauseMs - b.pauseMs);
for (const { text } of results) console.log(text);
for (const pauseMs of pauses) {
  const list = results.filter((result) => result.pauseMs === pauseMs);
  console.log(
    `${name} ${pauseMs} ms: sound before he resumed ${list.filter((r) => r.early !== null).length}/${list.length}, messages to the manager ${list.map((r) => r.sent).join(",")}, whole ${list.filter((r) => r.whole).length}/${list.length}, answered in ${list.map((r) => r.answer).join(",")} ms`,
  );
}
const used = readFileSync(`${dir}/seconds.log`, "utf8")
  .trim()
  .split("\n")
  .reduce((sum, row) => sum + Number(row.split(" ").at(-1)), 0);
console.log(`${used} s of real voice in all`);
process.exit(0);
