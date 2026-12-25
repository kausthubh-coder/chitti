import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserResource, HUMAN } from "@chitti/core/protocol";
import { z } from "zod";
import { createCards } from "../cards/cards.ts";
import { openEventLog } from "../events/eventLog.ts";
import { createLeases } from "../leases/leases.ts";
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

test("a key in what a tool says or fails with never reaches a model", async () => {
  const key = `${"AIza"}SyTestOnly-never-real_0123456789abc`;
  const read = defineTool({
    name: "read",
    description: "Reads a page",
    input: z.object({ fail: z.boolean() }),
    run: async ({ fail }) => {
      if (fail) throw new Error(`Couldn't open https://maps.test/?key=${key}`);
      return `alert: Your key is ${key}`;
    },
  });
  const gateway = createToolGateway("http://127.0.0.1:1", [read]);
  const { url, token } = gateway.endpoint("errands");
  const say = async (fail: boolean) =>
    (
      await (
        await gateway.handle(
          call(url, token, { id: 1, method: "tools/call", params: { name: "read", arguments: { fail } } }),
        )
      ).json()
    ).result.content[0].text;
  expect(await say(false)).toBe("alert: Your key is [key hidden by Chitti]");
  expect(await say(true)).toBe("Couldn't open https://maps.test/?key=[key hidden by Chitti]");
  const context = { botId: "errands", signal: new AbortController().signal, origin: { type: "chat" as const } };
  expect(await gateway.runApproved({ tool: "read", input: { fail: false } }, context)).toBe(
    "alert: Your key is [key hidden by Chitti]",
  );
});

test("a message ends a call that only waits for him, on a card or while he has the screen, and never one that is doing something", async () => {
  const log = openEventLog(join(mkdtempSync(join(tmpdir(), "chitti-waiting-")), "events.sqlite"));
  log.append({
    type: "bot.created",
    bot: { id: "school", color: "orange", blob: 2, job: "", task: "", apps: [], skills: [], createdAt: 0 },
  });
  const cards = createCards(log, () => "card");
  const leases = createLeases(log);
  const browser = browserResource("school");
  const look = defineTool({
    name: "look",
    description: "Looks at the page",
    input: z.object({}),
    async run(_, { botId, signal }) {
      (await leases.waitForScreen(browser, botId, signal)).close();
      await Bun.sleep(30);
      return "Looked";
    },
  });
  const gateway = createToolGateway("http://127.0.0.1:1", [...cards.tools, look]);
  const { url, token, endWaits } = gateway.endpoint("school");
  const run = async (name: string, args: object) => {
    const response = await gateway.handle(
      call(url, token, { id: 1, method: "tools/call", params: { name, arguments: args } }),
    );
    return ((await response.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  const askHim = () => run("need_you", { reason: "captcha", message: "Tick the box", surface: "browser" });

  const asked = askHim();
  await Bun.sleep(20);
  endWaits("A message came in.");
  expect(await asked).toBe("A message came in.");
  expect(log.state().cards.card!.status).toBe("open");
  expect(await askHim()).toBe("A message came in.");
  expect(await run("look", {})).toBe("Looked");

  endWaits(null);
  leases.acquire(browser, HUMAN);
  const looked = run("look", {});
  await Bun.sleep(20);
  endWaits("Another message came in.");
  expect(await looked).toBe("Another message came in.");
  leases.release(browser, HUMAN);

  endWaits(null);
  const looking = run("look", {});
  await Bun.sleep(10);
  endWaits("A third message came in.");
  expect(await looking).toBe("Looked");
  expect(Object.keys(log.state().leases)).toEqual([]);
});

test("a bot's endpoint names the tools it can list right now", async () => {
  let connected = true;
  const later = defineTool({ ...echo, name: "later", available: () => connected });
  const gateway = createToolGateway("http://127.0.0.1:1", [echo, later]);
  const { url, token, names } = gateway.endpoint("school");
  const listed = async () => {
    const reply = await gateway.handle(call(url, token, { jsonrpc: "2.0", id: 1, method: "tools/list" }));
    return ((await reply.json()) as { result: { tools: { name: string }[] } }).result.tools.map(({ name }) => name);
  };
  expect(names()).toEqual(["echo", "later"]);
  expect(await listed()).toEqual(names());
  connected = false;
  expect(names()).toEqual(["echo"]);
  expect(await listed()).toEqual(names());
});
