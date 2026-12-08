import { expect, test } from "bun:test";
import { deviceRows, usedLabel } from "./devices.logic";

test("one device list joins passkey devices and Tailscale devices, newest first", () => {
  const enrolled = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      name: "Laptop",
      route: "public",
      lastRoute: "cloudflare",
      lastRouteAt: 50,
      addedAt: 10,
      lastUsedAt: 50,
      current: true,
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Pixel",
      route: "android",
      lastRoute: "tailscale",
      lastRouteAt: 90,
      addedAt: 20,
      lastUsedAt: 90,
      current: false,
    },
  ] as const;
  const registered = [
    { id: "22222222-2222-4222-8222-222222222222", name: "Pixel", platform: "android", pushToken: null, at: 80 },
    {
      id: "tailnet-tablet",
      name: "Tablet",
      platform: "web",
      pushToken: null,
      at: 70,
      lastRoute: "tailscale",
      lastRouteAt: 70,
    },
  ] as const;
  expect(deviceRows(enrolled, registered, "22222222-2222-4222-8222-222222222222")).toEqual([
    {
      id: "22222222-2222-4222-8222-222222222222",
      name: "Pixel",
      kind: "android",
      via: "Tailscale",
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
