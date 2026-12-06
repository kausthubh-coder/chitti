import type { Device, WebDevice } from "@chitti/core/protocol";
import type { z } from "zod";

const CODE_LETTERS = /[^0-9A-HJKMNP-TV-Z]/g;

export function formatEnrollmentCode(typed: string) {
  const letters = typed.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1").replace(CODE_LETTERS, "").slice(0, 16);
  return letters.match(/.{1,4}/g)?.join("-") ?? "";
}

export const ENROLLMENT_CODE_LENGTH = 19;

export type DeviceRow = {
  id: string;
  name: string;
  kind: "android" | "web";
  via: "Tailscale" | "Cloudflare";
  addedAt: number | null;
  lastUsedAt: number;
  getsPhoneRequests: boolean;
  enrolled: boolean;
  current: boolean;
};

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
        via: "Cloudflare",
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
          via: "Tailscale",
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

export function countdownLabel(expiresAt: number, now: number) {
  const seconds = Math.max(0, Math.floor((expiresAt - now) / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
