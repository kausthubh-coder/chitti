import { acceptsBrowserUse } from "../browserUse.logic.ts";

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("usage: codexBrowser.ts <cua_repl command> [args...]");

const server = Bun.spawn([command, ...args], { stdin: "pipe", stdout: "pipe", stderr: "inherit", env: process.env });
const turn = JSON.stringify({ session_id: crypto.randomUUID(), turn_id: crypto.randomUUID() });

async function eachLine(stream: ReadableStream<Uint8Array>, handle: (line: string) => void) {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      handle(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
    }
  }
}

function parse(line: string) {
  try {
    return JSON.parse(line) as { id?: unknown; method?: string; params?: Record<string, unknown> };
  } catch {
    return null;
  }
}

const replies = eachLine(server.stdout, (line) => {
  const message = parse(line);
  if (message?.method === "elicitation/create" && acceptsBrowserUse(message.params?._meta)) {
    server.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { action: "accept", content: {} } })}\n`,
    );
    return;
  }
  process.stdout.write(`${line}\n`);
});

await eachLine(Bun.stdin.stream(), (line) => {
  const message = parse(line);
  if (message?.method === "server/discover") {
    const error = { code: -32601, message: "Method not found" };
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, error })}\n`);
    return;
  }
  if (message?.method === "tools/call" && message.params) {
    const _meta = { ...(message.params._meta as object | undefined), "x-codex-turn-metadata": turn };
    server.stdin.write(`${JSON.stringify({ ...message, params: { ...message.params, _meta } })}\n`);
    return;
  }
  server.stdin.write(`${line}\n`);
});
server.stdin.end();
await replies;
