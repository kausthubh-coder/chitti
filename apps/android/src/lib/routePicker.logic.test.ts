import { expect, test } from "bun:test";
import type { DeviceRoute } from "@chitti/core/protocol";
import { pickRoute, routeSwitch } from "./routePicker.logic";

test("Android prefers Tailscale, falls back, then switches back when Tailscale answers", async () => {
  const probed: DeviceRoute[] = [];
  let tailscaleUp = true;
  const check = (route: DeviceRoute) => {
    probed.push(route);
    return Promise.resolve(route === "tailscale" && !tailscaleUp ? null : { host: "Mac mini", route });
  };
  expect(await pickRoute(check, true)).toEqual({ host: "Mac mini", route: "tailscale" });
  tailscaleUp = false;
  expect(await pickRoute(check, true)).toEqual({ host: "Mac mini", route: "cloudflare" });
  expect(routeSwitch("tailscale", "cloudflare", 100, false)).toEqual({
    from: "tailscale",
    to: "cloudflare",
    at: 100,
    reason: "tailscale-unreachable",
  });
  tailscaleUp = true;
  expect(await pickRoute(check, true)).toEqual({ host: "Mac mini", route: "tailscale" });
  expect(routeSwitch("cloudflare", "tailscale", 200, false)).toEqual({
    from: "cloudflare",
    to: "tailscale",
    at: 200,
    reason: "tailscale-available",
  });
  expect(probed).toEqual(["tailscale", "tailscale", "cloudflare", "tailscale"]);
});

test("Android can still connect through Tailscale without a paired key", async () => {
  const check = async (route: DeviceRoute) => {
    expect(route).toBe("tailscale");
    return null;
  };
  expect(await pickRoute(check, false)).toBeNull();
  expect(await pickRoute(async (route) => ({ host: "Mac mini", route }), false)).toEqual({
    host: "Mac mini",
    route: "tailscale",
  });
});
