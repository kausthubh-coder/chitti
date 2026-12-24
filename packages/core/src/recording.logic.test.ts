import { expect, test } from "bun:test";
import { fileType } from "./files.logic.ts";
import { levelOf, NO_LEVELS, recordingFormat, recordingName, withLevel } from "./recording.logic.ts";

test("every browser's recording is named as a file Chitti plays as audio", () => {
  for (const only of ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm;codecs=opus"]) {
    const format = recordingFormat((mimeType) => mimeType === only);
    expect(format?.mimeType).toBe(only);
    const name = recordingName(new Date(2026, 11, 24, 9, 5, 7), format!.ext);
    expect(name).toStartWith("voice-2026-12-24-090507.");
    expect(fileType(name)?.kind).toBe("audio");
  }
  expect(recordingFormat(() => false)).toBeNull();
});

test("the meter is flat in silence, full at the loudest and keeps the newest sound at the end", () => {
  expect([levelOf(undefined), levelOf(-160), levelOf(-25), levelOf(0), levelOf(3)]).toEqual([0, 0, 0.5, 1, 1]);
  const levels = withLevel(withLevel(NO_LEVELS, 0.3), 0.9);
  expect(levels).toHaveLength(NO_LEVELS.length);
  expect(levels.slice(-2)).toEqual([0.3, 0.9]);
});
