import type { Device } from "./protocol.ts";

const EMULATOR_MODEL = /^(sdk_|google_sdk|Android SDK built for)|Emulator/;

export const DEVICE_SEEN_REFRESH_MS = 24 * 60 * 60_000;

export const isTestDevice = (device: Pick<Device, "name" | "test">) =>
  device.test === true || EMULATOR_MODEL.test(device.name);

export const sameRegistration = (known: Device, next: Omit<Device, "at">, now: number) =>
  now - known.at < DEVICE_SEEN_REFRESH_MS &&
  known.name === next.name &&
  known.platform === next.platform &&
  known.pushToken === next.pushToken &&
  known.test === next.test &&
  known.lastRoute === next.lastRoute &&
  JSON.stringify(known.plugins ?? []) === JSON.stringify(next.plugins ?? []);
