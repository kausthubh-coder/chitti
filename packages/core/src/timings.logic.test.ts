import { expect, test } from "bun:test";
import type { TimingSample } from "./protocol.ts";
import { screenTimings } from "./timings.logic.ts";

test("screen waits finish only on a drawn frame newer than the input acknowledgement", () => {
  let at = 10;
  const reports: TimingSample[] = [];
  const screen = screenTimings(
    at,
    () => at,
    (sample) => reports.push(sample),
  );

  at = 22;
  const initial = screen.frameReceived();
  expect(reports).toEqual([]);
  at = 35;
  screen.frameDrawn(initial);

  at = 45;
  const first = screen.inputSent();
  at = 51;
  const queuedFrame = screen.frameReceived();
  at = 53;
  screen.inputApplied(first);
  at = 59;
  screen.frameDrawn(queuedFrame);
  expect(reports).toEqual([{ span: "screen", ms: 25 }]);

  at = 64;
  screen.inputSent();
  at = 70;
  const fresh = screen.frameReceived();
  at = 81;
  screen.frameDrawn(fresh);
  screen.frameDrawn(fresh);
  expect(reports).toEqual([
    { span: "screen", ms: 25 },
    { span: "screen.input", ms: 36 },
  ]);
});
