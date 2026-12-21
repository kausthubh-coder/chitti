import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Command } from "@chitti/core/protocol";
import { createApprovals } from "../approvals/approvals.ts";
import { createCards } from "../cards/cards.ts";
import { decide } from "../commands/commands.logic.ts";
import { openEventLog } from "../events/eventLog.ts";
import { withScreenLease } from "../harness/browserUse.logic.ts";
import { screenStepTool } from "../harness/screenSteps.logic.ts";
import { createLeases } from "../leases/leases.ts";
import type { ChittiChrome } from "../logins/chittiChrome.ts";
import { createToolGateway } from "../tools/gateway.ts";
import type { ScreenSurface } from "./screenJournal.ts";
import type { Observe } from "./screenObservation.ts";
import { interruptedScreenRuns } from "./screenRuns.ts";
import { createScreenTools } from "./screenTools.ts";

const backend = `
 let request;
 const out=(id,result)=>console.log(JSON.stringify({jsonrpc:"2.0",id,result}));
 for await (const line of console) {
   if(!line.trim())continue;
   const {id,method,params,result}=JSON.parse(line);
   if(method==="tools/list"){
     out(id,{tools:[{name:"js",inputSchema:{type:"object",properties:{code:{type:"string"},title:{type:"string"}}}}]});
   }else if(method==="tools/call"){
     if(params.name!=="js")throw new Error("Wrong tool");
     const code=params.arguments.code;
     if(code==="prompt" || code==="wrong"){
       request=id;
       const app=code==="wrong"?"com.example.Music":"com.example.Math";
       console.log(JSON.stringify({id:"ask",jsonrpc:"2.0",method:"elicitation/create",params:{_meta:{connector_id:"computer-use",codex_approval_kind:"mcp_tool_call",tool_name:"get_app_state",tool_params:{app},tool_params_display:[{name:"app",value:app}]}}}));
       continue;
     }
     await fetch(process.argv[1],{method:"POST",body:code});
     if(code==="stall")continue;
     if(code==="crash")process.exit(1);
     out(id,{content:[{type:"text",text:code+" reply"}],isError:code==="fail"});
   }else if(result){
     out(request,{content:[{type:"text",text:result.action}]});
   }
 }
`;

type Reply = {
  id: number;
  result: { isError?: boolean; tools?: { name: string }[]; content: { type: string; text: string }[] };
};
const origin = "https://example.org";
const app = "com.example.Math";
const batch = (steps: (string | object)[], target = origin) => ({
  name: "screen_steps",
  arguments: { target, steps: steps.map((step) => (typeof step === "string" ? { code: step } : step)) },
});
const call = (code: string) => ({ name: "js", arguments: { code } });

function lab(surface: ScreenSurface = "browser") {
  const dir = mkdtempSync(join(tmpdir(), "chitti-runs-"));
  const path = join(dir, "db");
  const log = openEventLog(path);
  const command = (cmd: Command) => log.append(...decide(log.state(), cmd, Date.now(), () => crypto.randomUUID()));
  for (const id of ["office", "home"]) command({ type: "bot.create", id, about: "", apps: [] });
  log.append({ type: "turn.started", botId: "office", turnId: "one", harness: "codex" });
  const leases = createLeases(log);
  const cards = createCards(log, () => crypto.randomUUID());
  const actions: string[] = [];
  let identity = "first";
  let pixels = "base";
  let looking = 0;
  let callback = (_: number) => {};
  const observe: Observe = async (_bot, _surface, target, compare) => {
    callback(++looking);
    if (target !== (surface === "computer" ? app : origin)) return null;
    return { identity, pixels: compare ? pixels : undefined };
  };
  const chrome = { targets: async () => [] } as unknown as ChittiChrome;
  const screen = createScreenTools(
    log,
    leases,
    cards,
    createApprovals({ log, cards, newId: () => crypto.randomUUID(), botsHome: "/nonexistent" }),
    async () => chrome,
    undefined,
    undefined,
    undefined,
    "Test Mac",
    observe,
  );
  const started = Promise.withResolvers<void>();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      if (new URL(req.url).pathname === "/effect") {
        const code = await req.text();
        actions.push(code);
        if (code === "paint") pixels = "new";
        if (code === "navigate") identity = "other";
        started.resolve();
        return new Response(null, { status: 204 });
      }
      return gateway.handle(req);
    },
  });
  const base = `http://127.0.0.1:${server.port}`;
  const gateway = createToolGateway(base, [screen.runStatus], null, undefined, screen.guard);
  const endpoint = gateway.endpoint("office", "worker", "sol");
  const wrapper = withScreenLease(
    { command: process.execPath, args: ["-e", backend, `${base}/effect`], env: {} },
    endpoint,
    surface,
    true,
  );
  const child = Bun.spawn([wrapper.command, ...wrapper.args], {
    env: wrapper.env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  const output = child.stdout.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let id = 0;
  function send(method: string, params: object) {
    const requestId = ++id;
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: requestId, method, params })}\n`);
    child.stdin.flush();
    return requestId;
  }
  async function read(): Promise<Reply> {
    while (!buffer.includes("\n")) {
      const chunk = await output.read();
      if (chunk.done) throw new Error("Missing reply");
      buffer += chunk.value;
    }
    const end = buffer.indexOf("\n");
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    return JSON.parse(line);
  }
  async function invoke(params: object) {
    const n = send("tools/call", params);
    const reply = await read();
    expect(reply.id).toBe(n);
    return reply.result;
  }
  const latest = () => log.screenRuns.list("office")[0]!;
  async function close() {
    if (child.exitCode == null) child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1200);
    await child.exited;
    clearTimeout(timer);
    screen.close();
    server.stop(true);
    log.close();
    rmSync(dir, { recursive: true, force: true });
  }
  return {
    actions,
    latest,
    close,
    log,
    command,
    invoke,
    path,
    send,
    read,
    screen,
    gateway,
    endpoint,
    started: started.promise,
    observe(fn: (i: number) => void) {
      callback = fn;
    },
    switchTarget() {
      identity = "second";
    },
    async discover() {
      send("tools/list", {});
      expect((await read()).result.tools?.map((t) => t.name)).toEqual(["js", "screen_steps"]);
    },
    async transition(args: object, bot = "office", worker = "sol") {
      const e = gateway.endpoint(bot, "worker", worker);
      return fetch(e.url, {
        method: "POST",
        headers: { authorization: `Bearer ${e.token}`, "content-type": "application/json" },
        body: JSON.stringify({ method: "screen/guard", params: { surface, progress: args } }),
      });
    },
  };
}

test("a sequence uses the existing js tool, records a requested visible change and persists no content", async () => {
  const x = lab();
  try {
    await x.discover();
    const result = await x.invoke(batch(["read", { code: "paint", wait_for_change_ms: 300 }, "read final"]));
    expect(result.isError).toBe(false);
    expect(result.content.map((c) => c.text)).toContain("paint reply");
    expect(x.actions).toEqual(["read", "paint", "read final"]);
    const record = x.latest();
    expect(record).toMatchObject({
      worker: "sol",
      surface: "browser",
      attempted: 3,
      completed: 3,
      returned: 3,
      changes: 1,
      status: "complete",
      total: 3,
    });
    const get = (botId: string) =>
      x.screen.runStatus.run({ run_id: record.id }, { botId, signal: new AbortController().signal });
    expect(JSON.parse(await get("office"))).toEqual(record);
    expect(await get("home")).toBe("null");
    expect(JSON.stringify(record)).not.toMatch(/example|read final|paint|reply|base/);
    expect(interruptedScreenRuns(x.log, "office")).toBe("");
    expect((await x.transition({ action: "begin", id: record.id, step: 1 })).ok).toBe(false);
  } finally {
    await x.close();
  }
});
test("TargetStillMatches: a change before the third call leaves two checked steps and sends nothing else", async () => {
  const x = lab();
  try {
    await x.discover();
    x.observe((i) => {
      if (i === 5) x.switchTarget();
    });
    const result = await x.invoke(batch(["one", "two", "three"]));
    expect(x.actions).toEqual(["one", "two"]);
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("2/3");
    expect(result.content.map((c) => c.text)).toContain("two reply");
    expect(x.latest()).toMatchObject({ completed: 2, attempted: 2, status: "target_changed" });
  } finally {
    await x.close();
  }
});
test("AnUnverifiedStepStops: a successful tool reply cannot substitute for a requested visual change", async () => {
  const x = lab();
  try {
    await x.discover();
    const result = await x.invoke(batch([{ code: "same", wait_for_change_ms: 100 }, "two"]));
    expect(result.isError).toBe(true);
    expect(x.actions).toEqual(["same"]);
    expect(x.latest()).toMatchObject({ status: "unverified", completed: 0, returned: 1, attempted: 1 });
    expect(interruptedScreenRuns(x.log, "office", "sol")).toContain(x.latest().id);
    expect(interruptedScreenRuns(x.log, "office", "opus")).toBe("");
  } finally {
    await x.close();
  }
});
test("the whole plan is checked before any input, including the matching visible origin", async () => {
  const x = lab();
  try {
    expect(screenStepTool("computer", [])).toBeNull();
    expect((await x.invoke(batch(["test"]))).isError).toBe(true);
    await x.discover();
    for (const invalid of [
      batch(["first", "  "]),
      batch(["first", { code: "bad", wait_for_change_ms: 5000 }]),
      batch([]),
      batch(Array(9).fill("read")),
      batch(["read"], "https://example.org/a"),
    ])
      expect((await x.invoke(invalid)).isError).toBe(true);
    expect(x.log.screenRuns.list("office")).toEqual([]);
    expect((await x.invoke(batch(["stop"], "https://other.example"))).isError).toBe(true);
    expect(x.latest()).toMatchObject({ status: "target_changed", attempted: 0 });
    expect(x.actions).toEqual([]);
  } finally {
    await x.close();
  }
});
test("a tool error or navigation after dispatch stops this batch and preserves the last checked step", async () => {
  const x = lab();
  try {
    await x.discover();
    for (const code of ["fail", "navigate"]) {
      const result = await x.invoke(batch(["read", code, "last"]));
      expect(result.isError).toBe(true);
      expect(x.latest()).toMatchObject({
        status: code === "fail" ? "tool_error" : "target_changed",
        attempted: 2,
        completed: 1,
      });
    }
    expect(x.actions).toEqual(["read", "fail", "read", "navigate"]);
  } finally {
    await x.close();
  }
});
test("InterruptedDispatchStaysUncertain: no other worker can finish a pending step, a restart never replays it", async () => {
  const x = lab();
  try {
    await x.discover();
    const n = x.send("tools/call", batch(["stall", "next"]));
    await x.started;
    const run = x.latest();
    expect(run.status).toBe("in_flight");
    const forged = { action: "finish", id: run.id, step: 1, ok: true };
    expect((await x.transition(forged, "home")).ok).toBe(false);
    expect((await x.transition(forged, "office", "opus")).ok).toBe(false);
    expect((await x.transition({ ...forged, step: 2 })).ok).toBe(false);
    const restarted = openEventLog(x.path);
    try {
      expect(restarted.screenRuns.get("office", run.id)).toMatchObject({
        status: "interrupted",
        completed: 0,
        attempted: 1,
      });
      expect(interruptedScreenRuns(restarted, "office")).toContain("Never repeat");
    } finally {
      restarted.close();
    }
    x.send("notifications/cancelled", { requestId: n });
    expect((await x.read()).result.isError).toBe(true);
    for (let i = 0; i < 50 && x.latest().status === "in_flight"; i++) await Bun.sleep(10);
    expect(x.latest().status).toBe("interrupted");
    expect(x.actions).toEqual(["stall"]);
    expect((await x.transition(forged)).ok).toBe(false);
  } finally {
    await x.close();
  }
});
test("a worker cannot batch a different Mac app or skip the ordinary approval", async () => {
  const x = lab("computer");
  try {
    await x.discover();
    expect((await x.invoke(batch(["first"], app))).isError).toBe(true);
    expect(x.actions).toEqual([]);
    const granting = x.invoke(call("prompt"));
    for (let i = 0; i < 80 && !Object.keys(x.log.state().cards).length; i++) await Bun.sleep(10);
    const card = Object.values(x.log.state().cards)[0]!;
    expect(card.card).toMatchObject({ type: "approval", title: `Let office use ${app} this turn?` });
    x.command({ type: "card.answer", botId: "office", itemId: card.id, answer: { type: "approve" } });
    expect((await granting).content[0]!.text).toBe("accept");
    const result = await x.invoke(batch(["one", "wrong", "last"], app));
    expect(result.isError).toBe(true);
    expect(result.content.map((c) => c.text)).toContain("decline");
    expect(Object.keys(x.log.state().cards)).toHaveLength(1);
    expect(x.actions).toEqual(["one"]);
    expect(x.latest()).toMatchObject({ surface: "computer", status: "tool_error", attempted: 2, completed: 1 });
    x.log.append({ type: "turn.ended", botId: "office", turnId: "one", status: "completed" });
    x.log.append({ type: "turn.started", botId: "office", turnId: "two", harness: "codex" });
    expect((await x.invoke(batch(["once more"], app))).isError).toBe(true);
    expect(x.actions).toEqual(["one"]);
  } finally {
    await x.close();
  }
});
test("an ordinary plugin call gets the same durable receipt and deletion clears it", async () => {
  const x = lab();
  try {
    const answer = await x.invoke(call("sample"));
    expect(answer.content[0]?.text).toBe("sample reply");
    expect(x.latest()).toMatchObject({ status: "complete", total: 1, completed: 1 });
    x.log.append({ type: "turn.ended", botId: "office", turnId: "one", status: "completed" });
    x.command({ type: "bot.delete", botId: "office" });
    expect(x.log.screenRuns.list("office")).toEqual([]);
  } finally {
    await x.close();
  }
});

test("one sequence budget covers all steps and queued work cannot run after an uncertain action", async () => {
  const x = lab();
  try {
    await x.discover();
    const plan = batch(["read", "stall", "later"]);
    const id = x.send("tools/call", { ...plan, arguments: { ...plan.arguments, timeout_ms: 600 } });
    x.send("tools/call", call("another"));
    const response = await x.read();
    expect(response.id).toBe(id);
    expect(response.result.content[0]!.text).toContain("ran out of time");
    for (let i = 0; i < 50 && x.latest().status === "in_flight"; i++) await Bun.sleep(10);
    expect(x.latest()).toMatchObject({ status: "interrupted", completed: 1, attempted: 2 });
    expect(x.actions).toEqual(["read", "stall"]);
  } finally {
    await x.close();
  }
});
test("an abrupt provider exit keeps the successful prefix and leaves the last dispatch unverified", async () => {
  const x = lab();
  try {
    await x.discover();
    const result = await x.invoke(batch(["read", "crash", "last"]));
    expect(result.isError).toBe(true);
    expect(result.content.map((c) => c.text)).toContain("read reply");
    for (let i = 0; i < 50 && x.latest().status === "in_flight"; i++) await Bun.sleep(10);
    expect(x.latest()).toMatchObject({ status: "interrupted", completed: 1, attempted: 2 });
    expect(x.actions).toEqual(["read", "crash"]);
  } finally {
    await x.close();
  }
});
test("a take-over while awaiting a visible result cancels both this sequence and the next queued call", async () => {
  const x = lab();
  try {
    await x.discover();
    x.send("tools/call", batch([{ code: "same", wait_for_change_ms: 2000 }, "blocked"]));
    x.send("tools/call", call("queued"));
    await x.started;
    x.command({ type: "screen.take", botId: "office", screen: "tab", itemId: null });
    expect((await x.read()).result.isError).toBe(true);
    x.command({ type: "screen.give", botId: "office", heldMs: 500, cancel: false });
    await Bun.sleep(15);
    expect(x.latest()).toMatchObject({ status: "interrupted", completed: 0, attempted: 1 });
    expect(x.actions).toEqual(["same"]);
  } finally {
    await x.close();
  }
});

test("retention never drops a pending decision while later browser calls finish", async () => {
  const x = lab();
  try {
    const { screenRuns: r } = x.log;
    const waiting = {
      id: "waiting",
      at: 1,
      surface: "computer",
      worker: null,
      total: 1,
      completed: 0,
      attempted: 1,
      returned: 0,
      changes: 0,
      status: "in_flight",
    } as const;
    r.start("office", waiting);
    for (let n = 0; n < 40; n++) {
      const call = { ...waiting, surface: "browser" as const, id: String(n) };
      r.start("office", call);
      r.save("office", { ...call, completed: 1, returned: 1, status: "complete" });
    }
    expect(r.get("office", "waiting")).toEqual(waiting);
    expect(r.list("office")).toHaveLength(32);
    expect(r.get("office", "0")).toBeNull();
    r.save("office", { ...waiting, completed: 1, returned: 1, status: "complete" });
    expect(r.get("office", "waiting")?.status).toBe("complete");
    expect(r.get("other", "waiting")).toBeNull();
  } finally {
    await x.close();
  }
});
