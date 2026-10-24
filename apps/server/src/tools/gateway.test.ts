import { expect, test } from "bun:test";
import { z } from "zod";
import { createToolGateway, defineTool } from "./gateway.ts";

const echo = defineTool({
  name: "echo",
  description: "Says it back",
  input: z.object({ text: z.string() }),
  run: async ({ text }, { botId }) => `${botId} heard ${text}`,
});

const call = (url: string, token: string, body: unknown) =>
  new Request(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  });

test("a bot's token reaches its tools as that bot; other tokens are refused", async () => {
  const gateway = createToolGateway("http://127.0.0.1:1", [echo]);
  const { url, token } = gateway.endpoint("school");
  const listed = await (await gateway.handle(call(url, token, { jsonrpc: "2.0", id: 1, method: "tools/list" }))).json();
  expect(listed.result.tools[0]).toMatchObject({ name: "echo", inputSchema: { type: "object", required: ["text"] } });

  const called = await (
    await gateway.handle(
      call(url, token, {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "echo", arguments: { text: "hi" } },
      }),
    )
  ).json();
  expect(called.result).toEqual({ content: [{ type: "text", text: "school heard hi" }], isError: false });

  expect((await gateway.handle(call(url, "forged", { jsonrpc: "2.0", id: 3, method: "tools/list" }))).status).toBe(401);
});

test("bad arguments come back as a tool error the model can read", async () => {
  const gateway = createToolGateway("http://127.0.0.1:1", [echo]);
  const { url, token } = gateway.endpoint("inbox");
  const res = await (
    await gateway.handle(
      call(url, token, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "echo", arguments: {} } }),
    )
  ).json();
  expect(res.result.isError).toBe(true);
  expect(res.result.content[0].text).toStartWith("Bad arguments");
});
