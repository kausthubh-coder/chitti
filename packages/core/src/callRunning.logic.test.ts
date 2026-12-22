import { expect, test } from "bun:test";
import { runningLines, voiceRows } from "./callRunning.logic.ts";

const now = new Date(2026, 11, 21, 9).getTime();
const dec26 = new Date(2026, 11, 26, 10, 46).getTime();
const today = new Date(2026, 11, 21, 14, 5).getTime();

test("the opened row is one line for who does what and one for why the first voice isn't on", () => {
  const running = {
    voice: "ElevenLabs",
    skipped: [
      { voice: "Codex", why: "is at its limit", until: dec26 },
      { voice: "Claude", why: "voice isn't available yet" },
    ],
    model: "Opus",
    firstSoundMs: 640,
  };
  expect(runningLines(running, now)).toEqual([
    "ElevenLabs speaks, Opus does the work",
    "Codex is at its limit until Dec 26",
  ]);
  expect(runningLines({ ...running, skipped: [], model: null }, now)).toEqual(["ElevenLabs speaks"]);
  const honest = { ...running, thinks: "Claude", answeredMs: 1_240, skipped: [] };
  expect(runningLines(honest, now)).toEqual([
    "Claude talks, with ElevenLabs' voice, Opus does the work",
    "Picked up in 1.2 s, last answer in 0.6 s",
  ]);
  expect(runningLines({ ...honest, firstSoundMs: null }, now)[1]).toBe("Picked up in 1.2 s");
});

test("Settings says for each voice whether it's ready, and what it costs", () => {
  const voices = [
    { voice: "Codex", cost: null, why: "is at its limit", until: today },
    { voice: "Claude", cost: null, why: "voice isn't available yet" },
    { voice: "ElevenLabs", cost: "Uses your ElevenLabs credits", why: null },
  ];
  expect(voiceRows({ saved: true, voices }, now)).toEqual([
    { name: "Codex", line: "At its limit until 2:05 PM", key: false },
    { name: "Claude", line: "Voice isn't available yet", key: false },
    { name: "ElevenLabs", line: "Ready. Uses your ElevenLabs credits", key: true },
  ]);
});
