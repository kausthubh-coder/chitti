import { expect, test } from "bun:test";
import { IDLE_NOTE, notePlayed, placeIn } from "./voiceNotePlayer.logic.ts";

const on = { ...IDLE_NOTE, id: "one", on: true };
const heard = { currentTime: 2, playing: true, isLoaded: true, isBuffering: false, didJustFinish: false, error: null };

test("a playing note follows the sound", () => {
  expect(notePlayed(on, heard)).toEqual({ ...on, loaded: true, at: 2 });
});

test("a note started part way keeps its place until the sound reaches it", () => {
  expect(notePlayed({ ...on, at: 5 }, { ...heard, currentTime: 0 }).at).toBe(5);
});

test("a paused note keeps the place he scrubbed to", () => {
  const paused = { ...on, on: false, loaded: true, at: 7 };
  expect(notePlayed(paused, { ...heard, playing: false })).toBe(paused);
});

test("a note Android pauses shows as paused, and plays on when Android lets it", () => {
  const playing = { ...on, loaded: true, at: 2 };
  const paused = notePlayed(playing, { ...heard, playing: false });
  expect(paused).toEqual({ ...playing, on: false });
  expect(notePlayed(paused, heard)).toEqual(playing);
});

test("a note still loading is not taken for a paused one", () => {
  expect(notePlayed(on, { ...heard, playing: false })).toBe(on);
  const seeking = { ...on, loaded: true };
  expect(notePlayed(seeking, { ...heard, playing: false, isBuffering: true })).toBe(seeking);
});

test("a finished note goes back to its start and loads afresh next time", () => {
  expect(notePlayed({ ...on, loaded: true, at: 9 }, { ...heard, didJustFinish: true })).toEqual({
    ...IDLE_NOTE,
    id: "one",
  });
});

test("a note that breaks says so and stops", () => {
  expect(notePlayed(on, { ...heard, error: "gone" })).toMatchObject({ on: false, loaded: false, failed: true });
});

test("a touch on the wave is a place in the note, kept inside it", () => {
  expect(placeIn(50, 200, 20_000)).toBe(5);
  expect(placeIn(-10, 200, 20_000)).toBe(0);
  expect(placeIn(300, 200, 20_000)).toBe(20);
  expect(placeIn(10, 0, 20_000)).toBe(0);
});
