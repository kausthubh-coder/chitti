import { expect, test } from "bun:test";
import {
  nextSpeed,
  noteBars,
  noteSeconds,
  onThisDevice,
  otherFiles,
  sendingLine,
  waveOfLevels,
} from "./voiceNote.logic.ts";

test("bars keep a visible stub in silence and light up as the note plays", () => {
  expect(noteBars([0, 1, 0.5, 0], 0.5)).toEqual([
    { height: 12, heard: true },
    { height: 100, heard: true },
    { height: 56, heard: false },
    { height: 12, heard: false },
  ]);
  expect(noteBars([0.5], 0).map(({ heard }) => heard)).toEqual([false]);
});

test("a note shows its length until it plays, then where it is", () => {
  expect(noteSeconds(97_400, 0)).toBe(97);
  expect(noteSeconds(97_400, 12.3)).toBe(12.3);
});

test("speed goes round 1, 1.5 and 2", () => {
  expect([1, 1.5, 2].map(nextSpeed)).toEqual([1.5, 2, 1]);
});

test("the wave of a recording keeps its loud moments at any length", () => {
  const long = Array.from({ length: 800 }, (_, i) => (i === 410 ? 1 : 0.1));
  expect(waveOfLevels(long)).toHaveLength(40);
  expect(waveOfLevels(long).filter((level) => level === 1)).toHaveLength(1);
  expect(waveOfLevels([0.5, 1])).toHaveLength(40);
  expect(waveOfLevels([]).every((level) => level === 0)).toBe(true);
});

test("a voice message's own recording isn't listed as a file beside it", () => {
  const note = { path: "files/voice.m4a", ms: 1, wave: [] };
  expect(otherFiles([{ path: "files/voice.m4a" }, { path: "files/a.pdf" }], note)).toEqual([{ path: "files/a.pdf" }]);
  expect(otherFiles([{ path: "files/voice.m4a" }], undefined)).toHaveLength(1);
});

test("a recording that hasn't left the device plays from it, and says how far it is", () => {
  expect(["blob:http://mac/1", "file:///voice.wav", "files/voice.m4a"].map((path) => onThisDevice({ path }))).toEqual([
    true,
    true,
    false,
  ]);
  expect([0, 0.429, 1].map(sendingLine)).toEqual(["Sending… 0%", "Sending… 42%", "Writing out the words…"]);
});
