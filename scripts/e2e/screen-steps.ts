import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../../apps/server/src/app.ts";
import { withScreenLease } from "../../apps/server/src/harness/browserUse.logic.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import type { Cdp } from "../../apps/server/src/logins/cdp.ts";
import type { ChittiChrome } from "../../apps/server/src/logins/chittiChrome.ts";

const home = await mkdtemp(join(tmpdir(), "chitti-run-"));
const actions: string[] = [];
let page: Cdp;
let chrome: ChittiChrome;
const fixture = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/mcp") return app.gateway.handle(req);
    if (path === "/effect" && req.method === "POST") {
      const step = await req.text();
      actions.push(step);
      if (step === "paint")
        await page.send("Runtime.evaluate", {
          expression: "document.body.style.background='#123456';document.body.innerText='Changed'",
        });
      else if (step === "switch") await chrome.open(`${origin}/next`);
      else if (step === "reload") {
        const loaded = Promise.withResolvers<void>();
        const off = page.on("Page.loadEventFired", () => loaded.resolve());
        await page.send("Page.reload");
        await Promise.race([loaded.promise, Bun.sleep(3000)]);
        off();
      } else if (step !== "read") throw new Error("Unexpected fixture input");
      return new Response("ok");
    }
    return new Response("<!doctype html><title>Screen test</title><body>Before</body>", {
      headers: { "content-type": "text/html" },
    });
  },
});
const origin = `http://127.0.0.1:${fixture.port}`;
const app = createChitti({
  home,
  toolsBaseUrl: origin,
  headlessChrome: true,
  harnesses: { codex: new FakeHarness("codex") },
  sharedSkills: join(home, "skills"),
});
const botId = "screen";
const backend = `
 for await (const raw of console) {
    if(!raw.trim())continue;
    const {id,method,params}=JSON.parse(raw);
    if(method==="tools/list")console.log(JSON.stringify({id,result:{tools:[{name:"js",inputSchema:{type:"object",properties:{code:{type:"string"},title:{type:"string"}}}}]}}));
    if(method==="tools/call"){
      if(params.name!=="js")throw new Error("Unknown fixture tool");
      const res=await fetch(process.argv[1],{method:"POST",body:params.arguments.code});
      console.log(JSON.stringify({id,result:{content:[{type:"text",text:await res.text()}],isError:!res.ok}}));
    }
 }
`;
async function run(steps: (string | { code: string; wait_for_change_ms: number })[], target = origin) {
  const server = withScreenLease(
    { command: process.execPath, args: ["-e", backend, `${origin}/effect`], env: {} },
    app.gateway.endpoint(botId, "worker", "sol"),
    "browser",
    true,
  );
  const child = Bun.spawn([server.command, ...server.args], {
    env: server.env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  const timeout = setTimeout(() => child.kill(), 22000);
  try {
    const reader = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    const request = async (id: number, method: string, params: object) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      await child.stdin.flush();
      while (!buffer.includes("\n")) {
        const next = await reader.read();
        if (next.done) throw new Error("Missing response");
        buffer += next.value;
      }
      const end = buffer.indexOf("\n");
      const line = JSON.parse(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      assert.equal(line.id, id);
      return line.result;
    };
    const list = await request(1, "tools/list", {});
    assert.equal(list.tools.at(-1).name, "screen_steps");
    const result = await request(2, "tools/call", {
      name: "screen_steps",
      arguments: { target, steps: steps.map((s) => (typeof s === "string" ? { code: s } : s)) },
    });
    const receipt = app.log.screenRuns.list(botId)[0]!;
    assert(receipt, JSON.stringify(result));
    assert.equal(!result.isError, receipt.status === "complete");
    assert.equal(JSON.stringify(receipt).includes(origin), false);
    return receipt;
  } finally {
    child.stdin.end();
    await child.exited;
    clearTimeout(timeout);
  }
}
try {
  assert(app.dispatch(crypto.randomUUID(), { type: "bot.create", id: botId, about: "", apps: [] }).ok);
  app.log.append({ type: "turn.started", botId, turnId: "one", harness: "codex" });
  chrome = await app.browsers.chromeFor(botId);
  const initial = await chrome.targets();
  const tab = await chrome.open(origin);
  page = await chrome.connect(tab);
  for (const old of initial) await chrome.close(old);
  await page.send("Page.enable");
  for (let i = 0; i < 60 && !(await chrome.textOf(tab)).includes("Before"); i++) await Bun.sleep(50);
  assert((await chrome.textOf(tab)).includes("Before"));
  const offTarget = await run(["read"], "https://example.org");
  assert.equal(offTarget.attempted, 0);
  assert.equal(offTarget.status, "target_changed");
  const changed = await run(["read", { code: "paint", wait_for_change_ms: 1800 }, "read"]);
  assert.equal(changed.status, "complete");
  assert.equal(changed.changes, 1);
  assert.equal(changed.completed, 3);
  assert((await chrome.textOf(tab)).includes("Changed"));
  console.log("ok isolated Chrome changed pixels, no input on a mismatched origin, all three checked steps returned");
  const unchanged = await run([{ code: "read", wait_for_change_ms: 400 }, "paint"]);
  assert.equal(unchanged.status, "unverified");
  assert.equal(unchanged.returned, 1);
  assert.equal(unchanged.completed, 0);
  console.log("ok no visual change after success kept the second step from running");
  const reload = await run(["read", "reload", "paint"]);
  assert.equal(reload.status, "target_changed");
  assert.equal(reload.completed, 1);
  assert.equal(reload.attempted, 2);
  const switchTab = await run(["read", "switch", "paint"]);
  assert.equal(switchTab.status, "target_changed");
  assert.equal(switchTab.completed, 1);
  assert.deepEqual(actions, ["read", "paint", "read", "read", "read", "reload", "read", "switch"]);
  console.log("ok same-URL reload and new tab both stopped following input without retry");
  page.close();
  app.log.append({ type: "turn.ended", botId, turnId: "one", status: "completed" });
} finally {
  await app.close();
  fixture.stop(true);
  await rm(home, { recursive: true, force: true });
}
