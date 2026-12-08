import type { Device, DevicePairingRequest, DeviceRoute, WebDevice } from "@chitti/core/protocol";
import type { z } from "zod";

export type DeviceRow = {
  id: string;
  name: string;
  kind: "android" | "web";
  via: "Tailscale" | "Cloudflare" | null;
  addedAt: number | null;
  lastUsedAt: number;
  getsPhoneRequests: boolean;
  enrolled: boolean;
  current: boolean;
};

const routeLabel = (route?: DeviceRoute) =>
  route === "tailscale" ? "Tailscale" : route === "cloudflare" ? "Cloudflare" : null;

export function deviceRows(
  enrolled: readonly z.infer<typeof WebDevice>[],
  registered: readonly Device[],
  phoneId: string | null,
): DeviceRow[] {
  const enrolledIds = new Set(enrolled.map(({ id }) => id));
  return [
    ...enrolled.map(
      (device): DeviceRow => ({
        id: device.id,
        name: device.name,
        kind: device.route === "android" ? "android" : "web",
        via: routeLabel(device.lastRoute),
        addedAt: device.addedAt,
        lastUsedAt: device.lastUsedAt,
        getsPhoneRequests: device.id === phoneId,
        enrolled: true,
        current: device.current,
      }),
    ),
    ...registered
      .filter(({ id }) => !enrolledIds.has(id))
      .map(
        (device): DeviceRow => ({
          id: device.id,
          name: device.name,
          kind: device.platform,
          via: routeLabel(device.lastRoute),
          addedAt: null,
          lastUsedAt: device.at,
          getsPhoneRequests: device.id === phoneId,
          enrolled: false,
          current: false,
        }),
      ),
  ].sort((a, b) => b.lastUsedAt - a.lastUsedAt);
}

export function usedLabel(at: number, now: number) {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 2) return "used now";
  if (minutes < 60) return `used ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24 && new Date(at).toDateString() === new Date(now).toDateString()) return `used ${hours} h ago`;
  if (now - at < 6 * 86_400_000) return `used ${new Date(at).toLocaleDateString("en-US", { weekday: "short" })}`;
  return `used ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}

export function deviceLine(row: DeviceRow, now: number) {
  return [
    row.kind === "android" ? "Android app" : "Web",
    row.via ? `through ${row.via}` : "",
    usedLabel(row.lastUsedAt, now),
    row.current ? "this browser" : "",
    row.getsPhoneRequests ? "gets phone requests" : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export type PairingEnd = { reason: "denied" | "expired"; request: z.infer<typeof DevicePairingRequest> };

export function endedRequests(
  seen: readonly z.infer<typeof DevicePairingRequest>[],
  live: readonly string[],
  devices: readonly string[],
  denied: readonly string[],
  now: number,
): PairingEnd[] {
  return seen.flatMap((request): PairingEnd[] => {
    if (live.includes(request.requestId) || devices.includes(request.requestId)) return [];
    if (denied.includes(request.requestId)) return [{ reason: "denied", request }];
    if (request.expiresAt <= now) return [{ reason: "expired", request }];
    return [];
  });
}
