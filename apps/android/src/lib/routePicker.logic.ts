import type { DeviceConnection, DeviceRoute } from "@chitti/core/protocol";
import type { z } from "zod";

export type RouteSwitch = {
  from: DeviceRoute;
  to: DeviceRoute;
  at: number;
  reason: "tailscale-unreachable" | "tailscale-available" | "manual";
};

export type RouteReach = Record<DeviceRoute, "unknown" | "ok" | "down">;

export async function pickRoute(
  probe: (route: DeviceRoute) => Promise<z.infer<typeof DeviceConnection> | null>,
  canUsePublic: boolean,
) {
  const tailscale = await probe("tailscale");
  if (tailscale?.route === "tailscale") return { host: tailscale.host, route: "tailscale" } as const;
  if (!canUsePublic) return null;
  const cloudflare = await probe("cloudflare");
  if (cloudflare?.route === "cloudflare") return { host: cloudflare.host, route: "cloudflare" } as const;
  return null;
}

export function routeSwitch(from: DeviceRoute, to: DeviceRoute, at: number, manual: boolean): RouteSwitch | null {
  if (from === to) return null;
  return {
    from,
    to,
    at,
    reason: manual ? "manual" : to === "tailscale" ? "tailscale-available" : "tailscale-unreachable",
  };
}
