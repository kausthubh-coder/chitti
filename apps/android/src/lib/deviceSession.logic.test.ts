import { expect, test } from "bun:test";
import appConfig from "../../app.json";
import { deviceOrigin, serverOrigin, withDeviceSession } from "./deviceSession.logic";

const { publicServer } = appConfig.expo.extra;
const tailscaleServer = "https://chitti.tail0000.ts.net";

test("only the configured public HTTPS origins get device credentials", () => {
  expect(serverOrigin(` ${publicServer}/ `)).toBe(publicServer);
  expect(serverOrigin("https://user@chitti.example")).toBeNull();
  expect(serverOrigin("https://chitti.example/device")).toBeNull();
  expect(deviceOrigin(publicServer, publicServer)).toBe(true);
  expect(deviceOrigin(tailscaleServer, publicServer)).toBe(false);
  expect(deviceOrigin(`${publicServer}.example`, publicServer)).toBe(false);
  expect(deviceOrigin("http://localhost:5052", publicServer, "http://localhost:5052")).toBe(false);
  expect(deviceOrigin("https://localhost:5052", publicServer, "https://localhost:5052")).toBe(true);
});

test("a Tailscale request goes through without a device header", async () => {
  const response = await withDeviceSession(
    null,
    async (headers) => ({ headers, status: 401 }),
    () => true,
  );
  expect(response).toEqual({ headers: {}, status: 401 });
});

test("a public request rejected with 401 is replayed exactly once with the renewed token", async () => {
  const sent: Record<string, string>[] = [];
  const status = await withDeviceSession(
    async (rejected) => (rejected === null ? "first" : "renewed"),
    async (headers) => {
      sent.push(headers);
      return 401;
    },
    (response) => response === 401,
  );
  expect(status).toBe(401);
  expect(sent).toEqual([{ "x-chitti-device": "first" }, { "x-chitti-device": "renewed" }]);
});

test("a removed device cannot replay a request or open a new connection", async () => {
  const sent: Record<string, string>[] = [];
  const request = (token: string | null) =>
    withDeviceSession(
      async (rejected) => (rejected === null ? token : null),
      async (headers) => {
        sent.push(headers);
        return 401;
      },
      (response) => response === 401,
    );
  await expect(request("expired")).rejects.toThrow("Connect to Chitti again.");
  await expect(request(null)).rejects.toThrow("Connect to Chitti again.");
  expect(sent).toEqual([{ "x-chitti-device": "expired" }]);
});

test("ordinary failures from the public route do not renew the session", async () => {
  const sent: Record<string, string>[] = [];
  const status = await withDeviceSession(
    async () => "current",
    async (headers) => {
      sent.push(headers);
      return 503;
    },
    (response) => response === 401,
  );
  expect(status).toBe(503);
  expect(sent).toEqual([{ "x-chitti-device": "current" }]);
});
