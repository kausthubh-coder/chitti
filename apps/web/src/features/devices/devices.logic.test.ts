import { expect, test } from "bun:test";
import { countdownLabel, deviceRows, formatEnrollmentCode, usedLabel } from "./devices.logic";

test("a typed code is grouped in fours and fixes letters people mix up", () => {
  expect(formatEnrollmentCode("ab12cd34ef56gh78")).toBe("AB12-CD34-EF56-GH78");
  expect(formatEnrollmentCode("abo1 il2u")).toBe("AB01-112");
  expect(formatEnrollmentCode("AB12-CD34-EF56-GH78-ZZZZ")).toBe("AB12-CD34-EF56-GH78");
  expect(formatEnrollmentCode("ab12-")).toBe("AB12");
  expect(formatEnrollmentCode("")).toBe("");
});

test("one device list joins passkey devices and Tailscale devices, newest first", () => {
  const enrolled = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Laptop",
      route: "public",
      addedAt: 10,
      lastUsedAt: 50,
      current: true,
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Pixel",
      route: "android",
      addedAt: 20,
      lastUsedAt: 90,
      current: false,
    },
  ] as const;
  const registered = [
    { id: "22222222-2222-4222-8222-222222222222", name: "Pixel", platform: "android", pushToken: null, at: 80 },
    { id: "tailnet-tablet", name: "Tablet", platform: "web", pushToken: null, at: 70 },
  ] as const;
  expect(deviceRows(enrolled, registered, "22222222-2222-4222-8222-222222222222")).toEqual([
    {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Pixel",
      kind: "android",
      via: "Cloudflare",
      addedAt: 20,
      lastUsedAt: 90,
      getsPhoneRequests: true,
      enrolled: true,
      current: false,
    },
    {
      id: "tailnet-tablet",
      name: "Tablet",
      kind: "web",
      via: "Tailscale",
      addedAt: null,
      lastUsedAt: 70,
      getsPhoneRequests: false,
      enrolled: false,
      current: false,
    },
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Laptop",
      kind: "web",
      via: "Cloudflare",
      addedAt: 10,
      lastUsedAt: 50,
      getsPhoneRequests: false,
      enrolled: true,
      current: true,
    },
  ]);
});

test("last used reads like a person would say it", () => {
  const now = new Date(2026, 11, 6, 15, 0).getTime();
  expect(usedLabel(now - 30_000, now)).toBe("used now");
  expect(usedLabel(now - 12 * 60_000, now)).toBe("used 12 min ago");
  expect(usedLabel(now - 3 * 3_600_000, now)).toBe("used 3 h ago");
  expect(usedLabel(new Date(2026, 11, 3, 9, 0).getTime(), now)).toBe("used Thu");
  expect(usedLabel(new Date(2026, 10, 20, 9, 0).getTime(), now)).toBe("used Nov 20");
});

test("the code countdown shows minutes and seconds and stops at zero", () => {
  expect(countdownLabel(10 * 60_000, 0)).toBe("10:00");
  expect(countdownLabel(61_500, 0)).toBe("1:01");
  expect(countdownLabel(0, 5_000)).toBe("0:00");
});
