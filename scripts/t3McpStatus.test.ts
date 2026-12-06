import { expect, test } from "bun:test";
import { t3McpStatus } from "./t3McpStatus.mjs";

test("status probes the authenticated tool list and explains an empty list", async () => {
  let tools: { name: string }[] = [];
  let reason: string | null = null;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      expect(new URL(request.url).pathname).toBe("/mcp/t3");
      expect(request.headers.get("x-t3-thread")).toBe("service-status");
      expect(await request.json()).toMatchObject({ method: "tools/list" });
      if (request.headers.get("authorization") !== "Bearer fixture") return new Response(null, { status: 401 });
      return Response.json({ jsonrpc: "2.0", id: 1, result: { tools, _meta: { askCtoUnavailable: reason } } });
    },
  });
  try {
    for (const expected of ["CTO plugin is off.", "No bot has the CTO app."]) {
      reason = expected;
      expect(await t3McpStatus(server.url, "fixture")).toEqual({ askCto: false, reason });
    }
    tools = [{ name: "ask_cto" }];
    expect(await t3McpStatus(server.url, "fixture")).toEqual({ askCto: true, reason: null });
    expect(await t3McpStatus(server.url, "wrong")).toEqual({
      askCto: null,
      reason: "Coding-thread MCP returned HTTP 401.",
    });
  } finally {
    await server.stop(true);
  }
});
