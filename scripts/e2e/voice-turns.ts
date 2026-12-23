import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { emptyState } from "@chitti/core/state.logic";
import { voicePrompt } from "../../apps/server/src/calls/brief.logic.ts";
import { AGENT, API, elevenLabsVoice } from "../../apps/server/src/calls/elevenLabsVoice.ts";
import { fromBytes, LOUD, loudness, pcmMs, samplesIn } from "../../apps/server/src/calls/pcm.logic.ts";
import type { VoiceEvent } from "../../apps/server/src/calls/voice.ts";
import { openEventLog } from "../../apps/server/src/events/eventLog.ts";
import { keychainSecret } from "../../apps/server/src/logins/keychain.ts";
import { seedLab } from "../../apps/server/src/seed/lab.ts";

type Turn = { kind: "talk" | "work"; text: string; pauseMs?: number; rest?: string };

const TURNS: Turn[] = [
  { kind: "talk", text: "Hi there. Can you hear me okay?" },
  { kind: "work", text: "Remind me to call the dentist tomorrow at nine." },
  { kind: "talk", text: "How's your day going so far?" },
  { kind: "work", text: "Email Priya that I'm running ten minutes late." },
  { kind: "talk", text: "Do you like your job?" },
  { kind: "work", text: "Look up flights to Denver for the second week of January." },
  { kind: "talk", text: "Ha, fair enough. That's good to hear." },
  { kind: "work", text: "Can you find a quiet cafe near campus that's open late?" },
  { kind: "talk", text: "Tell me one thing you're good at." },
  { kind: "work", text: "Check if my package from Amazon shipped yet." },
  { kind: "talk", text: "Thanks, you're a big help." },
  { kind: "work", text: "I need you to move my study group", pauseMs: 1_100, rest: "to Thursday at five." },
  { kind: "work", text: "Um, can you move my study group to the", pauseMs: 1_100, rest: "the Thursday slot at five." },
  { kind: "work", text: "So for the lab [[slnc 450]] I need you to [[slnc 450]] ask Ravi if he has the data." },
];
const FRAME_MS = 20;
const dir = resolve(".verify/voice-turns");
mkdirSync(dir, { recursive: true });

export function recorded(text: string): Int16Array {
  const file = `${dir}/${Bun.hash(text).toString(36)}.wav`;
  if (!existsSync(file)) execFileSync("say", ["-v", "Samantha", "-o", file, "--data-format=LEI16@24000", text]);
  const bytes = readFileSync(file);
  const pcm = fromBytes(bytes.subarray(bytes.indexOf("data") + 8));
  const size = samplesIn(FRAME_MS);
  let from = 0;
  let to = pcm.length;
  while (from + size < to && loudness(pcm.subarray(from, from + size)) < LOUD) from += size;
  while (to - size > from && loudness(pcm.subarray(to - size, to)) < LOUD) to -= size;
  return pcm.slice(from, to);
}

function labPrompt() {
  const log = openEventLog(":memory:");
  seedLab(log);
  const state = log.state();
  const prompt = voicePrompt(
    state.bots.school ? state : emptyState(),
    { botId: "school", callId: "bench", from: "you", reason: null, assistant: false, screen: undefined },
    { lines: [], pending: [] },
  );
  log.close();
  return prompt;
}

const merge = (into: unknown, patch: unknown): unknown => {
  if (Array.isArray(into) && patch && typeof patch === "object" && !Array.isArray(patch))
    return into.map((each) => merge(each, patch));
  if (!into || !patch || typeof into !== "object" || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const out: Record<string, unknown> = { ...(into as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch)) out[key] = key in out ? merge(out[key], value) : value;
  return out;
};

const [name = "now", patchFile, only] = process.argv.slice(2);
const turns = only ? only.split(",").map((i) => TURNS[Number(i)]!) : TURNS;
const variant = patchFile ? (JSON.parse(readFileSync(patchFile, "utf8")) as { agent?: object; prompt?: string }) : {};
const agent = merge(AGENT, variant.agent ?? {}) as object;
const voice = elevenLabsVoice(keychainSecret("chitti-elevenlabs-dev", "Chitti ElevenLabs key"), API, agent);
const ledger = `${dir}/seconds.log`;

let on: (event: VoiceEvent) => void = () => {};
const prepared = Date.now();
const line = await voice.open(
  {
    callId: "bench",
    botId: "school",
    voice: "school",
    speed: "normal",
    language: "auto",
    opener: null,
    prompt: labPrompt() + (variant.prompt ? `\n\n${variant.prompt}` : ""),
  },
  (event) => on(event),
);
const openedAt = Date.now();
console.log(`${name}: opened in ${openedAt - prepared} ms`);

let speech: Int16Array = new Int16Array(0);
let at = 0;
let spokeAt = 0;
let running = true;
const size = samplesIn(FRAME_MS);
const hiss = () => Int16Array.from({ length: size }, () => Math.round((Math.random() - 0.5) * 60));
const feeding = (async () => {
  const from = performance.now();
  for (let frame = 0; running; frame++) {
    const wait = from + frame * FRAME_MS - performance.now();
    if (wait > 0) await Bun.sleep(wait);
    if (at < speech.length) {
      line.hear(speech.subarray(at, at + size));
      at += size;
      spokeAt = performance.now();
    } else line.hear(hiss());
  }
})();
const says = async (text: string) => {
  speech = recorded(text);
  at = 0;
  while (at < speech.length) await Bun.sleep(5);
};

type Result = { kind: Turn["kind"]; ms: number | null; handed: number; cutIn: boolean; said: string; marks: string };
const results: Result[] = [];
let closed = false;
for (const turn of turns) {
  if (closed) break;
  let first: number | null = null;
  let playedTo = 0;
  let handed = 0;
  let said = "";
  const marks: string[] = [];
  const events: { at: number; what: string }[] = [];
  let ended = false;
  let cutIn = false;
  on = (event) => {
    const now = performance.now();
    if (event.type === "closed") closed = true;
    if (event.type !== "audio") events.push({ at: now, what: event.type + ("role" in event ? `-${event.role}` : "") });
    if (event.type === "handoff") handed++;
    if (event.type === "said" && event.role === "bot") said += `${event.text} `;
    if (event.type === "flush") playedTo = now;
    if (event.type !== "audio") return;
    playedTo = Math.max(playedTo, now) + pcmMs(event.pcm.length);
    if (first !== null) return;
    for (let i = 0; i < event.pcm.length; i += size)
      if (loudness(event.pcm.subarray(i, i + size)) >= LOUD) {
        first = now + pcmMs(i);
        if (!ended) cutIn = true;
        break;
      }
  };
  await says(turn.text);
  if (turn.rest) {
    await Bun.sleep(turn.pauseMs ?? 0);
    await says(turn.rest);
  }
  ended = true;
  const endedAt = spokeAt;
  if (cutIn) first = null;
  const limit = performance.now() + 9_000;
  while (!closed && performance.now() < limit) {
    if (
      first !== null &&
      performance.now() > playedTo + 500 &&
      (turn.kind === "talk" || handed || performance.now() > playedTo + 1_800)
    )
      break;
    await Bun.sleep(10);
  }
  for (const e of events.filter((e) => e.at > endedAt))
    if (e.what !== "caption-you") marks.push(`${e.what}+${Math.round(e.at - endedAt)}`);
  const ms = first === null ? null : Math.round(first - endedAt);
  results.push({ kind: turn.kind, ms, handed, cutIn, said: said.trim(), marks: marks.join(" ") });
  console.log(
    `${turn.kind} ${String(ms).padStart(5)} ms  handed ${handed}${cutIn ? "  CUT IN" : ""}  "${said.trim()}"  ${marks.join(" ")}`,
  );
}
running = false;
await feeding;
line.close();
const seconds = Math.round((Date.now() - openedAt) / 1000);
appendFileSync(ledger, `${new Date().toISOString()} ${name} ${seconds}\n`);
const middle = (list: number[]) => {
  const sorted = list.toSorted((a, b) => a - b);
  const half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : Math.round((sorted[half - 1]! + sorted[half]!) / 2);
};
for (const kind of ["talk", "work"] as const) {
  const list = results.filter((r) => r.kind === kind);
  const times = list.flatMap((r) => (r.ms === null ? [] : [r.ms]));
  const handed = list.map((r) => r.handed);
  console.log(
    `${name} ${kind}: median ${times.length ? middle(times) : "-"} ms, worst ${Math.max(...times)} ms, ${times.length}/${list.length} answered, handed ${handed.join(",")}, cut in ${list.filter((r) => r.cutIn).length}`,
  );
}
const used = readFileSync(ledger, "utf8")
  .trim()
  .split("\n")
  .reduce((sum, row) => sum + Number(row.split(" ").at(-1)), 0);
console.log(`connected ${seconds} s this run, ${used} s in all`);
process.exit(0);
