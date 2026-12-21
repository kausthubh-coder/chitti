import { expect, test } from "bun:test";
import { DEVICE_SEEN_REFRESH_MS, isTestDevice, sameRegistration } from "./devices.logic.ts";
import type { Device } from "./protocol.ts";

test("an emulator or a test build is a test device, a real phone is not", () => {
  expect(isTestDevice({ name: "Pixel 9 Pro" })).toBe(false);
  expect(isTestDevice({ name: "Pixel 9 Pro", test: true })).toBe(true);
  expect(isTestDevice({ name: "sdk_gphone64_arm64" })).toBe(true);
  expect(isTestDevice({ name: "sdk_gphone_x86_64" })).toBe(true);
  expect(isTestDevice({ name: "Android SDK built for x86" })).toBe(true);
  expect(isTestDevice({ name: "Pixel_9_Emulator" })).toBe(true);
});

test("a phone opening the app again is the same registration until something about it changes", () => {
  const known: Device = {
    id: "pixel",
    name: "Pixel 9 Pro",
    platform: "android",
    pushToken: "t1",
    plugins: ["sms"],
    at: 0,
  };
  const { at: _, ...again } = known;
  expect(sameRegistration(known, again, 60_000)).toBe(true);
  expect(sameRegistration(known, { ...again, lastRouteAt: 60_000 }, 60_000)).toBe(true);
  expect(sameRegistration(known, { ...again, pushToken: "t2" }, 60_000)).toBe(false);
  expect(sameRegistration(known, { ...again, plugins: ["sms", "calls"] }, 60_000)).toBe(false);
  expect(sameRegistration(known, { ...again, name: "Pixel" }, 60_000)).toBe(false);
  expect(sameRegistration(known, { ...again, lastRoute: "cloudflare" }, 60_000)).toBe(false);
  expect(sameRegistration(known, again, DEVICE_SEEN_REFRESH_MS)).toBe(false);
});
