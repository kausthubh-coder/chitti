import { expect, test } from "bun:test";
import { assistSource } from "./assist.logic";
import { pillLevel, voiceActivity, voiceDisplay, WAVE_RADIUS, waveHeights } from "./voiceBars.logic";

test("setup shows the bot until mic samples arrive, and only a failed or idle session offers retry", () => {
  for (const phase of ["idle", "connecting", "live"] as const) {
    expect(voiceDisplay("starting", "engineer", phase, false)).toMatchObject({ mode: "pending", label: "engineer" });
  }
  expect(voiceDisplay("starting", "engineer", "connecting", true).mode).toBe("networkDelay");
  expect(voiceDisplay("starting", "engineer", "live", true).mode).toBe("micDelay");
  expect(voiceDisplay("starting", "engineer", "error", false).mode).toBe("retry");
  expect(voiceDisplay("starting", "engineer", "idle", true).mode).toBe("retry");
});

test("the label identifies the current speaker, including an interruption, and clears on loss of mic", () => {
  let current: ReturnType<typeof voiceActivity> = { state: "starting", until: 0 };
  const show = (now: number, mic: boolean, you: number, bot: number) => {
    current = voiceActivity(mic, you, bot, current.state, now, current.until);
    return voiceDisplay(current.state, "engineer", "live", false);
  };
  expect(show(0, true, 0, 0).label).toBe("Listening");
  expect(show(33, true, 0.55, 0)).toMatchObject({ mode: "hearing", label: "You" });
  expect(show(66, true, 0, 0.62)).toMatchObject({
    mode: "speaking",
    label: "engineer",
    description: "engineer is speaking",
  });
  expect(show(99, true, 0.8, 0.35).label).toBe("You");
  expect(show(132, false, 0, 0).mode).toBe("pending");
});

test("a single peak travels out from the middle, with the edges tapering and silence settling back to rest", () => {
  const rest = Array<number>(WAVE_RADIUS + 1).fill(0);
  const swell = (wave: number[], pill: number) =>
    Math.max(...[0, 1, 2, 3].map((phase) => pillLevel(wave, pill, phase)));
  let wave = waveHeights([1], 33, rest);
  expect(swell(wave, 0)).toBeGreaterThan(0.5);
  expect(swell(wave, 1)).toBeLessThan(swell(wave, 0) / 2);
  wave = waveHeights([0, 1], 33, wave);
  wave = waveHeights([0, 0, 1], 33, wave);
  expect(swell(wave, 1)).toBeGreaterThan(0.3);
  const full = Array<number>(WAVE_RADIUS + 1).fill(1);
  expect(swell(full, 3)).toBeLessThan(swell(full, 0));
  for (let i = 0; i < 60; i++) wave = waveHeights([], 33, wave);
  expect(wave.every((value) => value < 0.001)).toBe(true);
});

test("the Pixel launcher is identified by its visible name in the sharing chip", () => {
  expect(assistSource({ package: "com.google.android.apps.nexuslauncher", text: "" })).toBe("Home screen");
});

test("while the bot works on what he said, the sheet says Thinking until he talks or it answers", () => {
  for (const voice of ["listening", "hearing"] as const)
    expect(voiceDisplay("ready", "engineer", "live", false, voice).label).toBe("Listening");
  expect(voiceDisplay("ready", "engineer", "live", false, "thinking")).toEqual({
    mode: "thinking",
    label: "Thinking",
    description: "engineer is thinking",
  });
  expect(voiceDisplay("hearing", "engineer", "live", false, "thinking").label).toBe("You");
  expect(voiceDisplay("speaking", "engineer", "live", false, "thinking").label).toBe("engineer");
});
