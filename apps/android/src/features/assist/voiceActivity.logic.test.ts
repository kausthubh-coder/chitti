import { expect, test } from "bun:test";
import { voiceActivity, voiceStartup, voiceStatus, waveTarget } from "./voiceBars.logic";

test("permission alone never claims the mic is listening", () => {
  expect(voiceStatus(voiceActivity(false, 0, 0, "starting", 0, 0).state, "school", false)).toBe("Starting voice…");
  expect(voiceStatus(voiceActivity(true, 0, 0, "starting", 5, 0).state, "school", false)).toBe("Listening");
});

test("the pill follows live mic, response and interruption and releases in silence", () => {
  const you = voiceActivity(true, 0.5, 0, "ready", 100, 0);
  expect(you.state).toBe("hearing");
  const bot = voiceActivity(true, 0.04, 0.5, you.state, 180, you.until);
  expect(bot.state).toBe("speaking");
  const pause = voiceActivity(true, 0, 0, bot.state, 230, bot.until);
  expect(pause.state).toBe("speaking");
  const interrupt = voiceActivity(true, 0.86, 0.3, pause.state, 260, pause.until);
  expect(interrupt.state).toBe("hearing");
  expect(voiceActivity(true, 0, 0, interrupt.state, 700, interrupt.until).state).toBe("ready");
  expect(voiceActivity(false, 0, 0, interrupt.state, 300, interrupt.until).state).toBe("starting");
  expect(waveTarget(0, 0.025)).toBe(0);
  expect(waveTarget(0.3, 0)).toBeGreaterThan(0.5);
  expect(waveTarget(0, 1)).toBe(1);
});

test("an unavailable session offers a retry without restarting a live or connecting mic", () => {
  expect(voiceStartup("idle", false)).toEqual({ label: "Starting voice…", retry: false });
  expect(voiceStartup("connecting", true)).toEqual({ label: "Still connecting…", retry: false });
  expect(voiceStartup("live", true)).toEqual({ label: "Waiting for mic…", retry: false });
  expect(voiceStartup("error", false)).toEqual({ label: "Try voice again", retry: true });
  expect(voiceStartup("idle", true)).toEqual({ label: "Try voice again", retry: true });
});
