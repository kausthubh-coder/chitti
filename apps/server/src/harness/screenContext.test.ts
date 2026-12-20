import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withScreenLease } from "./browserUse.logic.ts";

import { screenContext, screenWatchdog } from "./screenContext.ts";

const runtime = `
let pending;
for await (const line of console) {
 if(!line.trim())continue;
 const {id,method,params}=JSON.parse(line);
 if(params?._meta?.stale){
   pending=id;
   console.log(JSON.stringify({jsonrpc:"2.0",id:"prompt",method:"elicitation/create",params:{_meta:{
     tool_call_id:"previous",connector_id:"computer-use",codex_approval_kind:"mcp_tool_call",
     tool_name:"get_app_state",tool_params:{app:"com.example.Math"},tool_params_display:[{name:"app",value:"Math"}]
   }}}));
   continue;
 }
 if(id==="prompt"){
   console.log(JSON.stringify({id:pending,jsonrpc:"2.0",result:{content:[{type:"text",text:JSON.parse(line).result.action}]}}));
   continue;
 }
 const result=method==="tools/list"?{tools:[{name:"js",description:"Browser APIs are disabled.",inputSchema:{properties:{code:{type:"string"},title:{type:"string"}}}}]}:{content:[{type:"text",text:JSON.stringify(params._meta)}],_meta:{surface:"Mac"}};
 console.log(JSON.stringify({id,jsonrpc:"2.0",result}));
}`;

test("split Mac wrapper scopes its manual and correlates every dispatched call", async () => {
  const dir = mkdtempSync(join(tmpdir(), "screen-context-"));
  const entry = join(dir, "cua-repl/bin/cua-repl.mjs");
  await Bun.write(entry, runtime);
  await Bun.write(join(dir, "cua/package.json"), JSON.stringify({ version: "0.2.6" }));
  await Bun.write(join(dir, "cua/docs/tinysky-alt-confirmations.md"), "Keep all restrictions.");
  let runId = "";
  let partial = false;
  let prompts = 0;
  const guard = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const {
        params: { progress },
      } = await req.json();
      if (!progress) {
        prompts++;
        return Response.json({ ok: true });
      }
      if (progress.action === "start") {
        runId = crypto.randomUUID();
        return new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode(`${JSON.stringify({ ok: true, runId })}\n`));
            },
          }),
        );
      }
      return Response.json({
        receipt: {
          id: runId,
          total: 1,
          completed: partial ? 0 : 1,
          status: partial ? "interrupted" : progress.ok ? "complete" : "tool_error",
        },
      });
    },
  });
  const wrapper = withScreenLease(
    { command: process.execPath, args: [entry], env: { CUA_REPL_ENABLED_SURFACES: "computer" } },
    { url: guard.url.href, token: "fixture" },
    "computer",
    true,
  );
  const child = Bun.spawn([wrapper.command, ...wrapper.args], {
    env: wrapper.env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  const reader = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
  let id = 0;
  async function request(method: string, params: object) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params })}\n`);
    child.stdin.flush();
    let line = "";
    while (!line.includes("\n")) {
      const chunk = await reader.read();
      if (chunk.done) throw Error("Missing reply");
      line += chunk.value;
    }
    return JSON.parse(line).result;
  }
  try {
    const listing = await request("tools/list", {});
    const call = (_meta: object = {}) => request("tools/call", { name: "js", arguments: { code: "look" }, _meta });
    const first = await call();
    const second = await call();
    const meta = JSON.parse(first.content[0].text);
    const turn = (result: typeof first) => JSON.parse(JSON.parse(result.content[0].text)["x-codex-turn-metadata"]);
    expect(turn(first).call_id).toBeString();
    expect(turn(second).session_id).toBe(turn(first).session_id);
    expect(turn(second).turn_id).not.toBe(turn(first).turn_id);
    expect(turn(second).call_id).not.toBe(turn(first).call_id);
    expect(meta.callId).toBe(turn(first).call_id);
    expect(first._meta).toEqual({ surface: "Mac" });
    expect(listing.tools[0].description).toContain("chitti_chrome");
    const policy = meta["openai/confirmation_policies"].computer_use;
    expect(policy).toContain("Keep all restrictions.");
    expect(policy).toContain("request_approval");
    expect(policy).toContain("perform_screen_approval");
    const stale = await call({ stale: true });
    expect(stale.isError).toBe(true);
    expect(stale.content[0].text).toBe("decline");
    expect(prompts).toBe(0);
    partial = true;
    expect((await call()).isError).toBe(true);
  } finally {
    child.stdin.end();
    await child.exited;
    guard.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Chrome keeps provider context, policy limits and separate permissions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chrome-context-"));
  try {
    const args = [join(dir, "cua-repl/bin/cua-repl.mjs")];
    const manifest = join(dir, "browser-desktop/package.json");
    await Bun.write(manifest, JSON.stringify({ version: "0.1.1" }));
    await Bun.write(join(dir, "browser-desktop/environment-docs/codex-app/confirmations.md"), "Browser rules");
    const context = screenContext("browser", args);
    const js = { name: "js", description: "Native computer APIs are disabled. Keep this." };
    context.describe([js]);
    expect(js.description).toContain("cua_repl if listed. Keep this.");
    const key = "openai/confirmation_policies";
    const turnKey = "x-codex-turn-metadata";
    const provider = { session_id: "session", turn_id: "turn", call_id: "provider", extra: true };
    const input = {
      callId: "provider",
      [turnKey]: provider,
      [key]: { computer_use: "other", browser_use: "Keep this policy" },
      trace: 7,
    };
    const { meta, callId } = context.metadata(input, "run");
    expect(callId).toBe("provider");
    expect(meta).toEqual({
      ...input,
      [key]: { computer_use: "other", browser_use: expect.stringMatching(/^Keep this policy.*request_approval/s) },
    });
    expect(context.metadata({}, "run").meta[key]).toEqual({
      browser_use: expect.stringMatching(/^Browser rules.*perform_screen_approval/s),
    });
    const large = { browser_use: "界".repeat(6600) };
    expect(context.metadata({ [key]: large }, "run").meta[key]).toEqual(large);
    const step1 = context.metadata({}, "run");
    const step2 = context.metadata({}, "run");
    expect(step1.callId).not.toBe(step2.callId);
    expect(JSON.parse(String(step1.meta[turnKey])).turn_id).toEqual(JSON.parse(String(step2.meta[turnKey])).turn_id);
    await Bun.write(manifest, JSON.stringify({ version: "unknown" }));
    expect(screenContext("browser", args).metadata(input, "run").meta).toEqual(input);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the watchdog gives explicit JS timeouts room to return a kernel reset", () => {
  expect(screenWatchdog("browser", { timeout_ms: 120000 })).toBeGreaterThan(120000);
  expect(screenWatchdog("computer", { timeout_ms: 120000 })).toBeGreaterThan(120000);
  expect(screenWatchdog("browser", { timeout_ms: NaN })).toBe(45000);
  expect(screenWatchdog("browser", {})).toBe(45000);
});
