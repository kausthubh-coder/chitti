import { expect, test } from "bun:test";
import { deviceLine, deviceRows, endedRequests, usedLabel } from "./deviceList.logic.ts";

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

test("a device row says its real route, when it was used and whether it is this browser", () => {
  const now = Date.UTC(2026, 11, 7, 12);
  const row = {
    id: "laptop",
    name: "kaust-pc · Zen",
    kind: "web",
    via: "Tailscale",
    addedAt: 1,
    lastUsedAt: now,
    getsPhoneRequests: false,
    enrolled: true,
    current: true,
  } as const;
  expect(deviceLine(row, now)).toBe("Web · through Tailscale · used now · this browser");
  expect(deviceLine({ ...row, kind: "android", via: null, current: false, getsPhoneRequests: true }, now)).toBe(
    "Android app · used now · gets phone requests",
  );
});

test("a request that leaves the list ends as denied or expired, and an approved one becomes a device", () => {
  const request = (requestId: string, expiresAt: number) => ({
    requestId,
    name: "Pixel 9 Pro",
    route: "cloudflare" as const,
    match: "482913",
    expiresAt,
    codeMadeAt: 0,
  });
  const live = request("11111111-1111-4111-8111-111111111111", 500);
  const approved = request("22222222-2222-4222-8222-222222222222", 500);
  const denied = request("33333333-3333-4333-8333-333333333333", 500);
  const expired = request("44444444-4444-4444-8444-444444444444", 100);
  const cancelled = request("55555555-5555-4555-8555-555555555555", 500);
  expect(
    endedRequests(
      [live, approved, denied, expired, cancelled],
      [live.requestId],
      [approved.requestId],
      [denied.requestId],
      200,
    ),
  ).toEqual([
    { reason: "denied", request: denied },
    { reason: "expired", request: expired },
  ]);
});
