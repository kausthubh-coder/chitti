import { expect, test } from "bun:test";
import { publicOrigin } from "./server.ts";

const at = (href: string, headers: Record<string, string> = {}) =>
  publicOrigin(new Request(href, { headers }), new URL(href));

test("the address Google sends him back to is the one he opened Chitti on, with https on the tailnet", () => {
  expect(at("http://chitti.tail0000.ts.net/api/connections/accounts")).toBe("https://chitti.tail0000.ts.net");
  expect(at("http://mac-mini.tail0000.ts.net:8443/x")).toBe("https://mac-mini.tail0000.ts.net:8443");
  expect(at("http://127.0.0.1:5065/x")).toBe("http://127.0.0.1:5065");
  expect(at("http://example.test/x", { "x-forwarded-proto": "https" })).toBe("https://example.test");
});
