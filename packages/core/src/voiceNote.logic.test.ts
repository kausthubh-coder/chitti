import { expect, test } from "bun:test";
import { noteBars, noteSeconds } from "./voiceNote.logic.ts";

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
