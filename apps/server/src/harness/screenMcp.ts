import { acceptsBrowserUse, autoAcceptBrowserUse, ComputerPrompt } from "./browserUse.logic.ts";

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("Missing screen MCP command");

const {
  CHITTI_SCREEN_URL: url,
  CHITTI_SCREEN_TOKEN: token,
  CHITTI_SCREEN_SURFACE: surface,
  CHITTI_SCREEN_CLAUDE: claude,
  ...env
} = process.env;
const server = Bun.spawn([command, ...args], { stdin: "pipe", stdout: "pipe", stderr: "inherit", env });
const turn = JSON.stringify({ session_id: crypto.randomUUID(), turn_id: crypto.randomUUID() });

async function eachLine(stream: ReadableStream<Uint8Array>, handle: (line: string) => void | Promise<void>) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      await handle(line);
    }
  }
}

const BROWSER_CALL_MS = 45_000;

type Message = { id?: string | number | null; method?: string; params?: Record<string, unknown> };

function parse(line: string): Message | null {
  try {
    return JSON.parse(line) as Message;
  } catch {
    return null;
  }
}

function send(line: string) {
  server.stdin.write(`${line}\n`);
  server.stdin.flush();
}

function forward(line: string) {
  process.stdout.write(`${line}\n`);
}

let pending: { signal: AbortSignal; id: Message["id"]; resolve: (line: string) => void } | null = null;
const replies = eachLine(server.stdout, async (line) => {
  const message = parse(line);
  const meta = message?.params?._meta as { connector_id?: string } | undefined;
  if (surface === "computer" && message?.method === "elicitation/create" && meta?.connector_id === "computer-use") {
    const call = pending;
    const prompt = ComputerPrompt.safeParse(message.params?._meta);
    let allowed = false;
    if (call && prompt.success) {
      try {
        const response = await lease(false, call.signal, prompt.data);
        allowed = ((await response.json()) as { ok?: boolean }).ok === true && !call.signal.aborted;
      } catch {}
    }
    if (!call?.signal.aborted)
      send(
        JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          result: { action: allowed ? "accept" : "decline", content: allowed ? {} : null },
        }),
      );
    return;
  }
  if (
    surface === "browser" &&
    message?.method === "elicitation/create" &&
    acceptsBrowserUse(message.params?._meta) &&
    (claude || !autoAcceptBrowserUse(message.params?._meta))
  ) {
    const allowed = autoAcceptBrowserUse(message.params?._meta);
    send(
      JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        result: { action: allowed ? "accept" : "decline", content: allowed ? {} : null },
      }),
    );
    return;
  }
  if (pending && message && !message.method && message.id === pending.id) pending.resolve(line);
  else forward(line);
});

async function lease(wait: boolean, signal: AbortSignal, appPrompt?: unknown) {
  if (!url || !token || !surface) throw new Error("The screen lease is unavailable.");
  const response = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ method: "screen/guard", params: { surface, wait, appPrompt } }),
    signal,
  });
  if (!response.ok) {
    const result = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(result?.error ?? "The screen lease is unavailable.");
  }
  return response;
}

async function guardMessage(stream: ReadableStreamDefaultReader<string>) {
  let line = "";
  while (!line.includes("\n")) {
    const next = await stream.read();
    if (next.done) throw new Error("The screen lease ended.");
    line += next.value;
  }
  const records = line
    .trim()
    .split("\n")
    .map((record) => JSON.parse(record) as { ok?: boolean; error?: string });
  const revoked = records.find((record) => record.error);
  if (revoked) throw new Error(revoked.error);
  return records[0];
}

function toolError(id: Message["id"], text: string) {
  forward(JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError: true } }));
}

async function act(message: Message, line: string) {
  const lifetime = new AbortController();
  let sent = false;
  let disconnected = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const stream = (await lease(true, lifetime.signal)).body!.pipeThrough(new TextDecoderStream()).getReader();
    const first = await guardMessage(stream);
    if (!first?.ok) throw new Error("The screen lease ended before the action.");
    const result = Promise.race([
      new Promise<string>((resolve) => {
        pending = { signal: lifetime.signal, id: message.id, resolve };
      }),
      guardMessage(stream).then(() => {
        throw new Error("The screen lease ended.");
      }),
      replies.then(() => {
        throw new Error("The screen tool disconnected.");
      }),
    ]);
    const outcome =
      surface === "browser"
        ? Promise.race([
            result,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => {
                timedOut = true;
                reject(new Error("The browser tool stopped responding."));
              }, BROWSER_CALL_MS);
            }),
          ])
        : result;
    send(line);
    sent = true;
    const answer = await outcome;
    clearTimeout(timer);
    pending = null;
    if (surface === "browser") {
      try {
        await lease(false, lifetime.signal);
      } catch (error) {
        throw new Error(`${(error as Error).message} The previous action may already have happened.`);
      }
    }
    forward(answer);
  } catch (error) {
    if (sent && pending) {
      server.kill("SIGKILL");
      disconnected = true;
      await server.exited;
    }
    let reason = (error as Error).message;
    if (timedOut) {
      await lease(false, lifetime.signal).catch((failure: Error) => {
        reason = failure.message;
      });
    }
    if (sent && pending)
      reason +=
        " The previous action may already have happened. Check the result before continuing. Do not repeat a send, payment or submission.";
    toolError(message.id, reason);
  } finally {
    clearTimeout(timer);
    pending = null;
    lifetime.abort();
  }
  if (disconnected) process.exit(1);
}

let actions = Promise.resolve();
await eachLine(Bun.stdin.stream(), (line) => {
  const message = parse(line);
  if (Array.isArray(message)) {
    forward(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Send screen tool calls one at a time." },
      }),
    );
    return;
  }
  if (message?.method === "server/discover") {
    forward(JSON.stringify({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } }));
    return;
  }
  if (message?.method !== "tools/call" || message.params?.name === "turn_ended") {
    send(line);
    return;
  }
  const _meta = { ...(message.params?._meta as object | undefined), "x-codex-turn-metadata": turn };
  const call = claude ? JSON.stringify({ ...message, params: { ...message.params, _meta } }) : line;
  actions = actions.then(() => act(message, call));
});
await actions;
server.stdin.end();
await replies;
