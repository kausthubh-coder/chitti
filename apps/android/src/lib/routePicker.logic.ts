import type { DeviceRoute } from "@chitti/core/protocol";

export type RouteSwitch = {
  from: DeviceRoute;
  to: DeviceRoute;
  at: number;
  reason: "tailscale-unreachable" | "tailscale-available" | "manual";
};

export type RouteReach = Record<DeviceRoute, "unknown" | "ok" | "down">;

export async function openFirstRoute<Line extends { close(): void }>(
  routes: DeviceRoute[],
  open: (route: DeviceRoute) => Promise<Line>,
) {
  const attempts = routes.map((route) => ({ route, line: open(route) }));
  const first = await Promise.any(attempts.map(async ({ route, line }) => ({ route, line: await line })));
  const other = attempts.find(({ route }) => route !== first.route);
  if (other?.route === "tailscale") return { ...first, tailscaleLater: other.line };
  other?.line.then(
    (late) => late.close(),
    () => {},
  );
  return { ...first, tailscaleLater: null };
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
