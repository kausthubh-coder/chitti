import { expect, test } from "bun:test";
import { codeProblem, connectProblem, hostOf, macRoute, RETRY_AFTER_LIMIT_MS } from "./connect.logic";

test("a code must be complete before the phone sends it", () => {
  expect(codeProblem("AB12-CD34-EF56")).toEqual({ on: "code", text: "Enter all 16 characters of the code." });
  expect(codeProblem("")).toEqual({ on: "code", text: "Enter all 16 characters of the code." });
  expect(codeProblem("AB12-CD34-EF56-GH78")).toBeNull();
});

test("each way connecting can end says what happened and where", () => {
  expect(connectProblem("connected", 0)).toBeNull();
  expect(connectProblem("invalid", 0)).toEqual({
    on: "code",
    text: "That code didn't work. It may have expired or been used. Get a new one in Settings → Devices.",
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
