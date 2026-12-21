import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ScreenEvent } from "../screen/screenTools.ts";
import type { ScreenOutcome } from "../usage/ledger.ts";
import { outcomeOf, type Reply } from "./screenOutcome.logic.ts";

const [command, ...args] = process.argv.slice(2);
const { CHITTI_SCREEN_URL: url, CHITTI_SCREEN_TOKEN: token, CHITTI_SCREEN_SURFACE: surface, ...env } = process.env;
if (!command || !url || !token || !surface) throw new Error("Missing the screen command or its Chitti connection");

const home = realpathSync(mkdtempSync(join(tmpdir(), "chitti-screen-")));
process.on("exit", () => rmSync(home, { recursive: true, force: true }));
const runtime = Bun.spawn([command, ...args], {
  stdin: "pipe",
  stdout: "pipe",
  stderr: "inherit",
  env: { ...env, CODEX_HOME: home },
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
  finish: (outcome: ScreenOutcome, reply?: () => void) => void;
};

const session = createHash("sha256")
  .update(env.BROWSER_USE_BACKEND_PATHS ?? token)
  .digest("hex");
const turn = randomUUID();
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
let heardBrowsers: ((reply: Reply) => void) | null = null;
const BROWSER_CHECK = "chitti-browser-check";
const NO_BROWSER =
  "Your Chrome is open, but the browser runtime can't see it, so nothing ran. Chitti logged the failure. Try once more, then report it and stop.";
let seen: number | undefined;

async function eachLine(stream: ReadableStream<Uint8Array>, handle: (line: string) => void | Promise<void>) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (line.trim()) await handle(line);
    }
  }
}

function toRuntime(message: object) {
  runtime.stdin.write(`${JSON.stringify(message)}\n`);
  runtime.stdin.flush();
}

const toBot = (line: string) => process.stdout.write(`${line}\n`);

function answer(id: Message["id"], text: string, isError: boolean) {
  toBot(JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError } }));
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
  const metadata = { turn_id: turn, call_id: randomUUID(), ...given, session_id: session };
  return {
    ...params,
    _meta: { "codex/sandbox-state-meta": ownFolder, ...meta, "x-codex-turn-metadata": JSON.stringify(metadata) },
  };
}

const runtimeCall = (id: string, name: string, args: object) =>
  toRuntime({
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: withSession({ name, arguments: args }),
  });

async function seesBrowser() {
  const reply = await new Promise<Reply>((resolve) => {
    heardBrowsers = resolve;
    runtimeCall(BROWSER_CHECK, "js", { code: "nodeRepl.write((await cua.listBrowsers()).length > 0)" });
  });
  runtimeCall(`${BROWSER_CHECK}-reset`, "js_reset", {});
  return reply.result?.content?.some((part) => part.text?.trim().endsWith("true")) === true;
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
  const call: Call = {
    id: message.id,
    prompts: new AbortController(),
    running: false,
    finish(outcome, reply) {
      if (current !== call) return;
      void guard({ done: { tool, outcome, ms: Date.now() - startedAt } }, AbortSignal.timeout(5000)).catch(() => {});
      current = null;
      stopRuntime(call);
      reply?.();
      lease.abort();
    },
  };
  current = call;
  try {
    const response = await guard({ since: seen }, lease.signal);
    if (!response.ok || !response.body) throw new Error(await response.text());
    await eachLine(response.body, async (line) => {
      const event = JSON.parse(line) as ScreenEvent;
      if (event.type !== "refused") seen = event.seq;
      if (event.type === "held") {
        browserSeen ||= await seesBrowser();
        if (current !== call) return;
        if (!browserSeen) return call.finish("no-browser", () => answer(call.id, NO_BROWSER, true));
        call.running = true;
        toRuntime({ ...message, params: withSession(message.params) });
      } else if (event.type === "taken") stopRuntime(call);
      else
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
  else if (message.id === BROWSER_CHECK) heardBrowsers?.(message);
  else if (message.id === `${BROWSER_CHECK}-reset`) return;
  else if (message.method || !screenCalls.has(message.id)) toBot(line);
  else if (current?.id === message.id && current?.running) {
    current.running = false;
    current.finish(outcomeOf(message), () => toBot(line));
  }
}).finally(() => process.exit());

let calls = Promise.resolve();
await eachLine(Bun.stdin.stream(), (line) => {
  const message = JSON.parse(line) as Message;
  const id = message.params?.requestId as Message["id"];
  if (message.method === "tools/call" && message.params?.name !== "turn_ended") {
    screenCalls.add(message.id);
    calls = calls.then(() => act(message));
  } else if (message.method === "tools/call" && surface === "browser")
    toBot(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { content: [] } }));
  else if (message.method === "notifications/cancelled" && screenCalls.has(id)) {
    if (current?.id === id) current?.finish("cancelled");
    else cancelled.add(id);
  } else toRuntime(message);
});
runtime.stdin.end();
await replies;
