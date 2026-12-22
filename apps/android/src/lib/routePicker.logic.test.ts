import { expect, test } from "bun:test";
import type { DeviceRoute } from "@chitti/core/protocol";
import { openFirstRoute, routeSwitch } from "./routePicker.logic";

class Line {
  closed = false;
  constructor(readonly route: DeviceRoute) {}
  close() {
    this.closed = true;
  }
}

function network() {
  const asked = new Map<DeviceRoute, ReturnType<typeof Promise.withResolvers<Line>>>();
  return {
    open(route: DeviceRoute) {
      const line = Promise.withResolvers<Line>();
      asked.set(route, line);
      return line.promise;
    },
    asked: () => [...asked.keys()],
    answers: (route: DeviceRoute) => {
      const line = new Line(route);
      asked.get(route)!.resolve(line);
      return line;
    },
    fails: (route: DeviceRoute) => asked.get(route)!.reject(new Error(`${route} is down`)),
  };
}

const both: DeviceRoute[] = ["tailscale", "cloudflare"];

test("Android asks both routes at once and uses the first that answers", async () => {
  const net = network();
  const first = openFirstRoute(both, net.open);
  expect(net.asked()).toEqual(both);
  const tailscale = net.answers("tailscale");
  expect(await first).toEqual({ route: "tailscale", line: tailscale, tailscaleLater: null });
  const spare = net.answers("cloudflare");
  await Bun.sleep(0);
  expect(spare.closed).toBe(true);
  expect(tailscale.closed).toBe(false);
});

test("Android takes Cloudflare while Tailscale is quiet, and hands over a Tailscale line that opens later", async () => {
  const net = network();
  const first = openFirstRoute(both, net.open);
  const cloudflare = net.answers("cloudflare");
  const { route, line, tailscaleLater } = await first;
  expect({ route, line }).toEqual({ route: "cloudflare", line: cloudflare });
  const tailscale = net.answers("tailscale");
  expect(await tailscaleLater).toBe(tailscale);
  expect(cloudflare.closed).toBe(false);
});

test("one failed route waits for the other, and both failing is a failure", async () => {
  const net = network();
  const first = openFirstRoute(both, net.open);
  net.fails("tailscale");
  const cloudflare = net.answers("cloudflare");
  const opened = await first;
  expect(opened.line).toBe(cloudflare);
  expect(opened.tailscaleLater).rejects.toThrow("tailscale is down");
  const neither = network();
  const none = openFirstRoute(both, neither.open);
  neither.fails("tailscale");
  neither.fails("cloudflare");
  expect(none).rejects.toThrow();
});

test("a route change says where he went and why", () => {
  expect(routeSwitch("tailscale", "tailscale", 100, false)).toBeNull();
  expect(routeSwitch("tailscale", "cloudflare", 100, false)).toEqual({
    from: "tailscale",
    to: "cloudflare",
    at: 100,
    reason: "tailscale-unreachable",
  });
  expect(routeSwitch("cloudflare", "tailscale", 200, false)).toEqual({
    from: "cloudflare",
    to: "tailscale",
    at: 200,
    reason: "tailscale-available",
  });
});
