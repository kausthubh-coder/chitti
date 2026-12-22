import { expect, test } from "bun:test";
import { routeSwitch } from "../../lib/routePicker.logic";
import {
  codeProblem,
  connectProblem,
  hostOf,
  macRoute,
  matchLabel,
  RETRY_AFTER_LIMIT_MS,
  switchLine,
} from "./connect.logic";

test("a code must be complete before the phone sends it", () => {
  expect(codeProblem("AB12-CD34-EF56")).toEqual({ on: "code", text: "Enter all 16 characters of the code." });
  expect(codeProblem("")).toEqual({ on: "code", text: "Enter all 16 characters of the code." });
  expect(codeProblem("AB12-CD34-EF56-GH78")).toBeNull();
});

test("each way connecting can end says what happened and where", () => {
  expect(connectProblem("connected", 0)).toBeNull();
  expect(connectProblem("invalid", 0)).toEqual({
    on: "code",
    text: "That code didn't work. It may have expired or been used. Get a new one in Settings, Mac and devices.",
  });
  expect(connectProblem("limited", 1_000)).toEqual({
    on: "form",
    text: "Too many tries. Wait a minute, then try again.",
    retryAt: 1_000 + RETRY_AFTER_LIMIT_MS,
  });
  expect(connectProblem("offline", 0)).toEqual({
    on: "form",
    text: "Couldn't reach Chitti. Check your connection and try again.",
  });
  expect(connectProblem("no-key", 0)?.text).toBe(
    "This phone couldn't make a secure key for Chitti, so it can't use the public link. Use Tailscale instead.",
  );
  expect(connectProblem("unavailable", 0)?.text).toBe("This build can't connect with a code. Use Tailscale instead.");
});

test("the Mac section names the address the app uses", () => {
  const publicServer = "https://chitti.example.workers.dev";
  const tailscaleServer = "https://chitti.tail0000.ts.net";
  expect(macRoute(publicServer, publicServer, tailscaleServer)).toBe("public");
  expect(macRoute(tailscaleServer, publicServer, tailscaleServer)).toBe("tailscale");
  expect(macRoute("http://192.168.1.20:4870", publicServer, tailscaleServer)).toBe("custom");
  expect(hostOf(tailscaleServer)).toBe("chitti.tail0000.ts.net");
  expect(hostOf("http://192.168.1.20:4870")).toBe("192.168.1.20:4870");
});

test("the pairing number reads as two groups of three", () => {
  expect(matchLabel("482913")).toBe("482 913");
  expect(matchLabel("007100")).toBe("007 100");
});

test("the last route switch says when and why in one line", () => {
  const dropped = routeSwitch("tailscale", "cloudflare", 0, false)!;
  expect(switchLine(dropped, "10:31 AM")).toBe(
    "Switched from Tailscale at 10:31 AM. It moves back when Tailscale answers again.",
  );
  expect(switchLine(routeSwitch("cloudflare", "tailscale", 0, false)!, "10:58 AM")).toBe(
    "Moved back to Tailscale at 10:58 AM, when it answered again.",
  );
  expect(switchLine(routeSwitch("tailscale", "cloudflare", 0, true)!, "9:02 PM")).toBe(
    "You switched to Cloudflare at 9:02 PM.",
  );
});
