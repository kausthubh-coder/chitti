import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { browserUseFolder } from "../screen/browserUse.ts";
import { browserServer, withScreenLease } from "./browserUse.logic.ts";
import { prepareCodexHome } from "./codex/codexHome.ts";
import { FakeHarness } from "./fakeHarness.ts";

const home = await mkdtemp(join(tmpdir(), "chitti-browser-runtime-"));
const codexHome = prepareCodexHome(join(home, "codex"), homedir(), []);
assert(codexHome.cuaRepl, "ChatGPT's computer use plugin is installed on this Mac");
const app = createChitti({
  home,
  toolsBaseUrl: "http://127.0.0.1:0",
  harnesses: { codex: new FakeHarness("codex", 5) },
  browse: true,
  report: (line) => console.error(line),
});
const server = startHttp({
  port: 0,
  host: "127.0.0.1",
  webDist: join(home, "none"),
  version: "test",
  chitti: app,
  whoIs: trustLocal,
});
assert(app.dispatch(crypto.randomUUID(), { type: "bot.create", id: "probe", about: "", apps: [] }).ok);

const endpoint = { ...app.gateway.endpoint("probe", "worker"), url: `http://127.0.0.1:${server.port}/mcp` };
const pinned = browserServer(codexHome.cuaRepl, join(browserUseFolder(home), "probe.sock"));
assert(pinned);
const { command, args, env } = withScreenLease(pinned, endpoint, "browser");
const runtime = Bun.spawn([command, ...args], {
  stdin: "pipe",
  stdout: "pipe",
  stderr: "inherit",
  env: { ...process.env, ...env },
});
type Reply = { id?: number; method?: string; result?: { content?: { text?: string }[]; isError?: boolean } };
const replies = new Map<number, (reply: Reply) => void>();
void (async () => {
  let buffer = "";
  const decoder = new TextDecoder();
  for await (const chunk of runtime.stdout) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      const reply = JSON.parse(line) as Reply;
      if (reply.id && !reply.method) replies.get(reply.id)?.(reply);
    }
  }
})();
let id = 0;
function send(method: string, params: object) {
  const mine = ++id;
  runtime.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: mine, method, params })}\n`);
  runtime.stdin.flush();
  return Promise.race([
    new Promise<Reply>((resolve) => replies.set(mine, resolve)),
    Bun.sleep(60_000).then(() => {
      throw new Error(`${method} did not answer`);
    }),
  ]);
}

try {
  await send("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: { elicitation: {} },
    clientInfo: { name: "chitti-e2e", version: "1" },
  });
  runtime.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
  const listed = await send("tools/call", {
    name: "js",
    arguments: { code: 'nodeRepl.write("browsers: " + (await cua.listBrowsers()).length)' },
  });
  const text = listed.result?.content?.map((part) => part.text).join("\n") ?? "";
  assert(!listed.result?.isError, text);
  assert.match(text, /browsers: 1/);
  console.log("ok the runtime Chitti starts for a bot lists that bot's Chrome");
} finally {
  runtime.kill();
  await server.stop(true);
  await app.close();
  await rm(home, { recursive: true, force: true });
}
process.exit(0);
