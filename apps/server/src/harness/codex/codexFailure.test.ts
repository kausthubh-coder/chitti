import { expect, onTestFinished, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UNCONFIRMED_TURN } from "../../bots/crew.logic.ts";
import type { HarnessEvent, TurnRequest } from "../harness.ts";
import { CodexHarness } from "./codexHarness.ts";
import { CodexRpc } from "./codexRpc.ts";

function fixture(script: string, screen = false, answerMs?: number) {
  const root = mkdtempSync(join(tmpdir(), "chitti-codex-failures-"));
  const path = join(root, "server.ts");
  const record = join(root, "methods");
  writeFileSync(
    path,
    `
    import { appendFileSync } from "node:fs";
    const capture = (value) => appendFileSync(${JSON.stringify(join(root, "responses"))}, JSON.stringify(value) + "\\n");
    import { createInterface } from "node:readline";
    const send = (message) => console.log(JSON.stringify(message));
    let attempts = 0;
    for await (const line of createInterface({ input: process.stdin })) {
      const {method, params, id, result} = JSON.parse(line);
      if (id === undefined) continue;
      appendFileSync(${JSON.stringify(record)}, JSON.stringify([method, params?.model, params?.cursor]) + "\\n");
      const respond = (result) => send({id, result});
      const reject = (message, data) => send({id, error: {code: -32000, message, data}});
      const notify = (method, fields) => send({method, params: {threadId: params.threadId, ...fields}});
      const start = () => respond({turn: {id: "turn"}});
      const finish = (error) => notify("turn/completed", {turn: {id: "turn", status: error ? "failed" : "completed", error}});
      ${script}
      if (method === "thread/start") respond({thread: {id:"fresh"}});
      else if (method === "skills/list") respond({data: []});
      else if (method === "model/list") respond({data: [{model: "gpt-6.2-sol"}, {model: "gpt-6.3-astra"}]});
      else if (method === "turn/start") { start(); finish(); }
      else respond({});
    }
  `,
  );
  const logs: string[] = [];
  const command = [process.execPath, path];
  const home = { dir: root, home: root, computerUse: screen, cuaRepl: screen ? { command: "fixture" } : null };
  const harness = new CodexHarness((line) => logs.push(line), command, home, answerMs);
  const events: HarnessEvent[] = [];
  const run = (options: Partial<TurnRequest> = {}) =>
    harness.run(
      {
        session: null,
        cwd: root,
        instructions: "",
        text: "Check the backup",
        images: [],
        tools: { url: "http://127.0.0.1:1/mcp", token: "fixture", agent: "manager" },
        browser: null,
        signal: new AbortController().signal,
        ...options,
      },
      (event) => events.push(event),
    );
  const calls = () =>
    readFileSync(record, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as [string, string | null, string | null]);
  onTestFinished(async () => {
    await harness.close();
    rmSync(root, { recursive: true, force: true });
  });
  const responses = () =>
    readFileSync(join(root, "responses"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  return { harness, run, events, calls, logs, command, root, responses };
}

test("unexpected provider requests do not grant new rights, even for an origin the worker could normally visit", async () => {
  const app = fixture(`
    if(method==="turn/start"){
      start();
      send({id:"a",method:"item/permissions/requestApproval",params:{permissions:{network:{enabled:true}}}});
      send({id:"b",method:"item/commandExecution/requestApproval",params:{}});
      send({id:"c",method:"item/fileChange/requestApproval",params:{}});
      send({id:"d",method:"mcpServer/elicitation/request",params:{_meta:{connector_id:"browser-use",codex_approval_kind:"mcp_tool_call",tool_name:"download_browser_files",origin:"https://site.test"}}});
      continue;
    }
    if(!method){
      capture([id,result]);
      if(++attempts===4) send({method:"turn/completed",params:{threadId:"fresh", turn:{status:"completed",id:"turn"}}});
      continue;
    }
  `);
  expect((await app.run()).status).toBe("completed");
  expect(Object.fromEntries(app.responses())).toEqual({
    a: { permissions: {}, scope: "turn" },
    b: { decision: "decline" },
    c: { decision: "decline" },
    d: { action: "decline", content: null, _meta: null },
  });
});

test("a resumed Codex session drops old tools, including native control, when its scope changes", async () => {
  const app = fixture(
    `
    if(method==="thread/start"||method==="thread/resume")
      capture([params.sandbox, Object.keys(params.config).filter(key=>key.startsWith("mcp_servers.")).sort()]);
  `,
    true,
  );
  const result = await app.run();
  const session = result.session;
  const browser = { socket: "/tmp/fake.sock" };
  for (const options of [{ computer: true }, { computer: true, browser }, { browser }, { browser }, {}]) {
    expect((await app.run({ session, ...options })).status).toBe("completed");
  }
  const gateway = "mcp_servers.chitti";
  const mac = "mcp_servers.cua_repl";
  const chrome = "mcp_servers.chitti_chrome";
  expect(app.responses()).toEqual([
    ["workspace-write", [gateway]],
    ["workspace-write", [gateway, mac]],
    ["workspace-write", [gateway, chrome, mac]],
    ["workspace-write", [gateway, chrome]],
    ["workspace-write", [gateway]],
  ]);
});

test("Codex losing the connection after dispatch stops manager replay even before the start acknowledgement", async () => {
  const app = fixture('if (method === "turn/start") process.exit(1);');
  const result = await app.run();
  expect(result).toEqual({
    status: "failed",
    session: "fresh",
    error: UNCONFIRMED_TURN,
    failure: "unconfirmed",
  });
  expect(app.events.filter((event) => event.type === "accepted")).toHaveLength(1);
  expect(app.calls().filter(([method]) => method === "turn/start")).toHaveLength(1);
});

test("an unconfirmed Codex card never claims a receipt", async () => {
  const app = fixture('if (method === "turn/start") process.exit(1);');
  const result = await app.run({ answerId: "card:answer" });
  expect(result.error).toBe(UNCONFIRMED_TURN);
  expect(app.events.filter((event) => event.type === "accepted")).toEqual([]);
});

test("a failed Codex resume on expired sign-in never opens a replacement thread or sends work", async () => {
  const app = fixture(`
    if (method === "thread/resume") {
      console.error("private fixture");
      console.log("private fixture");
      reject("401 Unauthorized. private fixture");
      continue;
    }
  `);
  const result = await app.run({ session: "saved" });
  expect(result).toMatchObject({ status: "failed", session: "saved", error: expect.stringContaining("sign-in") });
  expect(app.calls().map(([method]) => method)).not.toContain("thread/start");
  expect(app.calls().map(([method]) => method)).not.toContain("turn/start");
  expect(JSON.stringify([app.events, result, app.logs])).not.toContain("private fixture");
});

test("Codex distinguishes a structured quota rejection from a failure after a hidden tool starts", async () => {
  const app = fixture(`
    if (method === "turn/start") {
      start();
      if (attempts++) notify("item/started", {item: {type: "mcpToolCall", server: "chitti", tool: "work"}});
      finish({message: "private fixture", codexErrorInfo: {responseTooManyFailedAttempts: {httpStatusCode: 429}}});
      continue;
    }
  `);
  const first = await app.run();
  expect(first.error).toContain("usage limit");
  expect(app.events.filter((event) => event.type === "accepted")).toHaveLength(0);
  const second = await app.run({ session: "fresh" });
  expect(second.error).toContain("usage limit");
  expect(app.events.filter((event) => event.type === "accepted")).toHaveLength(1);
  expect(JSON.stringify([app.events, first, second, app.logs])).not.toContain("private fixture");
});

test("a model lookup outage cannot pin the fallback catalog or dispatch against an unavailable model", async () => {
  const app = fixture(`
    if (method === "model/list") {
      if (!attempts++) reject("503 service unavailable. private fixture");
      else if (!params.cursor) respond({data: [{model: "gpt-6.2-sol"}], nextCursor: "next"});
      else respond({data: attempts > 3 ? [] : [{model: "gpt-6.3-astra"}]});
      continue;
    }
  `);
  expect(await app.run()).toMatchObject({ status: "failed", error: expect.stringContaining("service unavailable") });
  expect((await app.run({ model: "astra" })).status).toBe("completed");
  expect((await app.run()).status).toBe("completed");
  expect(
    app
      .calls()
      .filter(([method]) => method === "thread/start")
      .map(([, model]) => model),
  ).toEqual(["gpt-6.3-astra", "gpt-6.2-sol"]);
});

test("an app-server that never answers initialize releases every caller and can be started again", async () => {
  const app = fixture(`
    if (method === "initialize") {
      const { existsSync, writeFileSync } = await import("node:fs");
      const marker = process.env.HOME + "/stalled";
      if (!existsSync(marker)) {
        writeFileSync(marker,"");
        continue;
      }
    }
  `);
  const rpc = new CodexRpc(app.command, async () => null, undefined, { HOME: app.root, PATH: process.env.PATH }, 500);
  onTestFinished(() => rpc.close());
  const pending = await Promise.allSettled([rpc.start(), rpc.start()]);
  expect(pending.map((p) => p.status)).toEqual(["rejected", "rejected"]);
  await rpc.start();
  expect(app.calls().map(([method]) => method)).toEqual(["initialize", "initialize"]);
});

test("an initialize rejection prevents dispatch and the next request uses a clean process", async () => {
  const app = fixture(`
    if (method === "initialize") {
      const { existsSync, writeFileSync } = await import("node:fs");
      const marker = process.env.HOME + "/rejected";
      if (!existsSync(marker)) {
        writeFileSync(marker,"");
        reject("private fixture", {codexErrorInfo: "unauthorized"});
        continue;
      }
    }
  `);
  const result = await app.run();
  expect(result.error).toContain("sign-in");
  expect(app.calls().map(([method]) => method)).toEqual(["initialize"]);
  expect((await app.run()).status).toBe("completed");
  expect(app.calls().filter(([method]) => method === "turn/start")).toHaveLength(1);
  expect(JSON.stringify([app.logs, result])).not.toContain("private fixture");
});

test("a late failure from a different turn cannot settle an active Codex turn", async () => {
  const app = fixture(`
    if (method === "turn/start") {
      start();
      notify("turn/started", {turn: {id: "turn"}});
      notify("turn/completed", {turn: {id: "previous", status: "failed", error: {message:"503 unavailable"}}});
      notify("error", {turnId: "turn", willRetry: true, error: {message:"503 unavailable"}});
      finish();
      continue;
    }
  `);
  expect((await app.run({ answerId: "card:answer" })).status).toBe("completed");
  expect(app.events.filter((event) => event.type === "accepted")).toHaveLength(1);
});

test("a disconnected Codex stream does not trigger a quota retry from incidental text", async () => {
  const app = fixture(`
    if (method === "turn/start") {
      start();
      finish({message: "429 private fixture", codexErrorInfo: {responseStreamDisconnected: {httpStatusCode: 429}}});
      continue;
    }
  `);
  expect((await app.run()).error).toBe(UNCONFIRMED_TURN);
  expect(app.events.filter((event) => event.type === "accepted")).toHaveLength(1);
});

test("an ambiguous internal failure replying to turn/start is not a safe rejection", async () => {
  const app = fixture('if (method === "turn/start") { reject("internal error. private fixture"); continue; }');
  expect((await app.run()).error).toBe(UNCONFIRMED_TURN);
  expect(app.events.filter((event) => event.type === "accepted")).toHaveLength(1);
});

test("a Codex limit without any usage windows still reaches the runner", async () => {
  const app = fixture(`
    if (method === "turn/start") {
      start();
      notify("account/rateLimits/updated", {rateLimits: {rateLimitReachedType: "usageLimitExceeded"}});
      finish({message:"private fixture", codexErrorInfo: "usageLimitExceeded"});
      continue;
    }
  `);
  expect((await app.run()).error).toContain("usage limit");
  expect(app.events.filter((event) => event.type === "limits")).toMatchObject([
    { type: "limits", limits: { harness: "codex", windows: [], blocked: true } },
  ]);
});

test("Codex sees work recorded only in the terminal turn before an outage", async () => {
  const app = fixture(`
    if (method === "turn/start") {
      start();
      notify("turn/completed", {turn: {id:"turn", status:"failed", error: {message:"503 service unavailable"},
        items: [{type:"userMessage"}, {type:"mcpToolCall", server:"chitti", tool:"work"}]}});
      continue;
    }
  `);
  expect((await app.run()).error).toContain("service unavailable");
  expect(app.events.filter((event) => event.type === "accepted")).toHaveLength(1);
});

test("a terminal Codex rejection in the start reply settles without a second notification", async () => {
  const app = fixture(`
    if (method === "turn/start") {
      respond({turn:{id:"turn", status:"failed", error:{codexErrorInfo:"unauthorized"}, items:[]}});
      continue;
    }
  `);
  const result = await app.run({ answerId: "card:answer" });
  expect(result.error).toContain("sign-in");
  expect(app.events.filter((event) => event.type === "accepted")).toHaveLength(0);
}, 2000);

test("Codex says when it may be quiet for long: while it reasons and while it compacts", async () => {
  const app = fixture(`
    if (method === "turn/start") {
      start();
      const item = (at, type, id) => notify("item/" + at, {turnId: "turn", item: {id, type}});
      item("started", "reasoning", "r1");
      notify("item/reasoning/summaryTextDelta", {turnId: "turn", itemId: "r1", delta: "Hm"});
      item("completed", "reasoning", "r1");
      item("started", "commandExecution", "c1");
      item("completed", "commandExecution", "c1");
      item("started", "contextCompaction", "k1");
      item("completed", "contextCompaction", "k1");
      item("started", "reasoning", "r2");
      notify("error", {turnId: "turn", willRetry: true, error: {message: "Reconnecting... 1/5"}});
      send({method: "account/rateLimits/updated", params: {rateLimits: {primary: null, secondary: null, rateLimitReachedType: null}}});
      finish();
      continue;
    }
  `);
  const heard: boolean[] = [];
  expect((await app.run({ heard: (quietIsNormal) => heard.push(quietIsNormal) })).status).toBe("completed");
  expect(heard).toEqual([true, true, false, false, false, true, false, true, false, false]);
});

test("a stopped turn that Codex no longer runs ends right away", async () => {
  const stop = new AbortController();
  const app = fixture(`
    if (method === "turn/start") { start(); notify("turn/started", {turn: {id: "turn"}}); continue; }
    if (method === "turn/interrupt") { reject("no active turn to interrupt"); continue; }
  `);
  const result = await app.run({ signal: stop.signal, heard: () => stop.abort() });
  expect(result).toEqual({ session: "fresh", status: "interrupted", error: null });
});

test("an app-server that doesn't answer an interrupt is restarted and the session goes on", async () => {
  const stop = new AbortController();
  const app = fixture(
    `
    if (method === "turn/start" && params.input[0].text === "Hang") {
      start();
      notify("turn/started", {turn: {id: "turn"}});
      continue;
    }
    if (method === "turn/interrupt") continue;
  `,
    false,
    300,
  );
  const hung = await app.run({ text: "Hang", signal: stop.signal, heard: () => stop.abort() });
  expect(hung.status).toBe("failed");
  expect(app.logs).toContain("Codex didn't answer an interrupt. Restarting its app-server.");
  expect(await app.run({ session: "fresh" })).toEqual({ session: "fresh", status: "completed", error: null });
  expect(app.calls().filter(([method]) => method === "initialize")).toHaveLength(2);
});
