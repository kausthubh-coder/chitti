import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { jsonWithoutKeys } from "../logins/serviceKeys.logic.ts";
import type { ScreenEvent } from "../screen/screenTools.ts";
import type { ScreenOutcome } from "../usage/ledger.ts";
import { outcomeOf, type Reply, whyNoBrowser } from "./screenOutcome.logic.ts";

const [command, ...args] = process.argv.slice(2);
const {
  CHITTI_SCREEN_URL: url,
  CHITTI_SCREEN_TOKEN: token,
  CHITTI_SCREEN_AGENT: agent,
  CHITTI_SCREEN_SURFACE: surface,
  CHITTI_SCREEN_CHECK_LIMIT_MS: checkLimitMs = "30000",
  ...env
} = process.env;
if (!command || !url || !token || !agent || !surface)
  throw new Error("Missing the screen command or its Chitti connection");

const runtime = Bun.spawn([command, ...args], {
  stdin: "pipe",
  stdout: "pipe",
  stderr: "inherit",
  env,
});

type Message = {
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
};
type Call = {
  id: Message["id"];
  prompts: AbortController;
  running: boolean;
  finish: (outcome: ScreenOutcome, reply?: () => void, why?: string) => void;
};

const session = createHash("sha256")
  .update(JSON.stringify([env.BROWSER_USE_BACKEND_PATHS ?? token, agent]))
  .digest("hex");
let turn = randomUUID();
const ownFolder = {
  permissionProfile: {
    type: "managed",
    file_system: {
      type: "restricted",
      entries: [
        { path: { type: "special", value: { kind: "root" } }, access: "read" },
        { path: { type: "path", path: process.cwd() }, access: "write" },
      ],
    },
    network: "restricted",
  },
  sandboxCwd: pathToFileURL(process.cwd()).href,
  useLegacyLandlock: false,
};
const screenCalls = new Set<Message["id"]>();
const cancelled = new Set<Message["id"]>();
let current: Call | null = null;
let browserSeen = surface !== "browser";
let checking: Promise<string | null> | null = null;
let handingBack = Promise.resolve();
let holdingTabs = false;
let reattach = false;
let resting = new AbortController();
const heard = new Map<Message["id"], (reply: Reply) => void>();
const HAND_BACK_LIMIT_MS = 5000;
const LIST_BROWSERS = `let browsers = await cua.listBrowsers();
for (let tries = 0; !browsers.length && tries < 10; tries++) {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  browsers = await cua.listBrowsers();
}
nodeRepl.write(browsers.length > 0);`;
const eachTab = (code: string) => `for (const { id } of await agent.browsers.list()) {
  const browser = await agent.browsers.get(id);
  await Promise.all((await browser.tabs.list()).map(async (listed) => {
    const tab = await browser.tabs.get(listed.id);
    ${code}
  }));
}`;
const ATTACH_TABS = eachTab("await tab.dev.logs({}).catch(() => {});");
const KEEP_TABS_OPEN = eachTab("await tab.markHandoff();");
const noBrowser = (why: string) =>
  `Your Chrome is open, but the browser runtime can't see it, so nothing ran (${why}). Chitti logged the failure. Try once more, then report it and stop.`;
let seen: number | undefined;

async function eachLine(stream: ReadableStream<Uint8Array>, handle: (line: string) => void) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (line.trim()) handle(line);
    }
  }
}

function toRuntime(message: object) {
  runtime.stdin.write(`${JSON.stringify(message)}\n`);
  runtime.stdin.flush();
}

const toBot = (message: object) => process.stdout.write(`${jsonWithoutKeys(message)}\n`);

function answer(id: Message["id"], text: string, isError: boolean) {
  toBot({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError } });
}

const guard = (params: object, signal: AbortSignal) =>
  fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ method: "screen/guard", params: { surface, ...params } }),
    signal,
  });

async function decidePrompt(message: Message) {
  const allowed = current
    ? await guard({ prompt: message.params?._meta }, current.prompts.signal)
        .then(async (response) => ((await response.json()) as { ok?: boolean }).ok === true)
        .catch(() => false)
    : false;
  toRuntime({
    jsonrpc: "2.0",
    id: message.id,
    result: { action: allowed ? "accept" : "decline", content: allowed ? {} : null },
  });
}

function withSession(params: Record<string, unknown> = {}) {
  const meta = (params._meta ?? {}) as Record<string, unknown>;
  const given = JSON.parse(String(meta["x-codex-turn-metadata"] ?? "{}")) as object;
  const metadata = {
    turn_id: turn,
    call_id: randomUUID(),
    ...given,
    ...(surface === "browser" ? { turn_id: turn } : {}),
    session_id: session,
  };
  return {
    ...params,
    _meta: { "codex/sandbox-state-meta": ownFolder, ...meta, "x-codex-turn-metadata": JSON.stringify(metadata) },
  };
}

const ask = (name: string, args: object) =>
  new Promise<Reply>((resolve) => {
    const id = `chitti-${randomUUID()}`;
    const limit = setTimeout(() => {
      toRuntime({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: id } });
      resolve({ error: { message: `no answer in ${Number(checkLimitMs) / 1000} seconds` } });
    }, Number(checkLimitMs));
    heard.set(id, (reply) => {
      clearTimeout(limit);
      resolve(reply);
    });
    toRuntime({ jsonrpc: "2.0", id, method: "tools/call", params: withSession({ name, arguments: args }) });
  });

async function checkBrowser() {
  const reply = await ask("js", { code: LIST_BROWSERS });
  await ask("js_reset", {});
  return whyNoBrowser(reply);
}

async function letGoOfTabs() {
  if (!holdingTabs) return;
  holdingTabs = false;
  const { result } = await ask("js", { code: KEEP_TABS_OPEN });
  await ask("turn_ended", { hook_event_name: "Stop", session_id: session, turn_id: turn });
  turn = randomUUID();
  reattach = !result?.content?.some((part) => part.text);
  if (!reattach && !result?.isError) await ask("js_reset", {});
}

function handBackTabs() {
  handingBack = handingBack.then(() => Promise.race([letGoOfTabs(), Bun.sleep(HAND_BACK_LIMIT_MS)]));
  return handingBack;
}

async function rest() {
  if (!holdingTabs) return;
  resting.abort();
  const rested = new AbortController();
  resting = rested;
  try {
    const response = await guard({ resting: true }, rested.signal);
    await eachLine(response.body!, () => void handBackTabs().then(() => rested.abort()));
  } catch {
    if (!rested.signal.aborted) await handBackTabs();
  }
}

function stopRuntime(call: Call) {
  if (call.running) toRuntime({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: call.id } });
  call.running = false;
  call.prompts.abort();
}

async function act(message: Message) {
  if (cancelled.delete(message.id)) return;
  const lease = new AbortController();
  const tool = String(message.params?.name);
  const startedAt = Date.now();
  let held = false;
  const call: Call = {
    id: message.id,
    prompts: new AbortController(),
    running: false,
    finish(outcome, reply, why) {
      if (current !== call) return;
      void guard({ done: { tool, outcome, ms: Date.now() - startedAt, why } }, AbortSignal.timeout(5000)).catch(
        () => {},
      );
      current = null;
      stopRuntime(call);
      reply?.();
      lease.abort();
      void rest();
    },
  };
  const start = async (dialogShown: boolean) => {
    held = true;
    let why: string | null = null;
    if (!browserSeen) {
      checking ??= checkBrowser().finally(() => {
        checking = null;
      });
      why = await checking;
      browserSeen = why === null;
    }
    await handingBack;
    if (current !== call || !held) return;
    resting.abort();
    if (why !== null) return call.finish("no-browser", () => answer(call.id, noBrowser(why), true), why);
    call.running = true;
    holdingTabs = surface === "browser";
    if (reattach && !dialogShown) {
      reattach = false;
      await ask("js", { code: ATTACH_TABS });
    }
    if (!call.running) return;
    toRuntime({ ...message, params: withSession(message.params) });
  };
  current = call;
  try {
    const response = await guard({ since: seen }, lease.signal);
    if (!response.ok || !response.body) throw new Error(await response.text());
    await eachLine(response.body, (line) => {
      const event = JSON.parse(line) as ScreenEvent;
      if (event.type !== "refused") seen = event.seq;
      if (event.type === "held") void start(event.dialogOpen);
      else if (event.type === "taken") {
        held = false;
        stopRuntime(call);
        void handBackTabs();
      } else
        call.finish(event.type === "refused" ? "refused" : "taken-over", () =>
          answer(call.id, event.text, event.type === "refused"),
        );
    });
    throw new Error("it closed the connection");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    call.finish("refused", () =>
      answer(call.id, `Chitti stopped this call: ${reason}. Look again before you continue.`, true),
    );
  }
}

const replies = eachLine(runtime.stdout, (line) => {
  const message = JSON.parse(line) as Message & Reply;
  if (message.method === "elicitation/create") void decidePrompt(message);
  else if (heard.has(message.id)) {
    heard.get(message.id)?.(message);
    heard.delete(message.id);
  } else if (message.method || !screenCalls.has(message.id)) toBot(message);
  else if (current?.id === message.id && current?.running) {
    const call = current;
    call.running = false;
    call.finish(outcomeOf(message), () => toBot(message));
  }
}).finally(() => process.exit());

process.on("SIGTERM", () => {
  if (current) stopRuntime(current);
  void handBackTabs().then(() => process.exit());
});

let calls = Promise.resolve();
await eachLine(Bun.stdin.stream(), (line) => {
  const message = JSON.parse(line) as Message;
  const id = message.params?.requestId as Message["id"];
  if (message.method === "tools/call" && message.params?.name !== "turn_ended") {
    screenCalls.add(message.id);
    calls = calls.then(() => act(message));
  } else if (message.method === "tools/call" && surface === "browser")
    toBot({ jsonrpc: "2.0", id: message.id, result: { content: [] } });
  else if (message.method === "notifications/cancelled" && screenCalls.has(id)) {
    if (current?.id === id) current?.finish("cancelled");
    else cancelled.add(id);
  } else if (message.method === "server/discover")
    toBot({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
  else if (message.method === "initialize")
    toRuntime({ ...message, params: { ...message.params, capabilities: { elicitation: {} } } });
  else toRuntime(message);
});
await handBackTabs();
runtime.stdin.end();
await replies;
