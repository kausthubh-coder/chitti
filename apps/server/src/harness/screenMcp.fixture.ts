import { appendFileSync } from "node:fs";

const lines = process.env.FAKE_RUNTIME_LOG!;
const reply = (id: unknown, text: string) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } })}\n`);
const fail = (id: unknown, message: string) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32602, message } })}\n`);

appendFileSync(lines, `${JSON.stringify({ home: process.env.CODEX_HOME })}\n`);
let buffer = "";
for await (const chunk of Bun.stdin.stream().pipeThrough(new TextDecoderStream())) {
  buffer += chunk;
  const complete = buffer.split("\n");
  buffer = complete.pop()!;
  for (const line of complete) {
    appendFileSync(lines, `${line}\n`);
    const { id, method, params } = JSON.parse(line);
    if (method !== "tools/call") continue;
    const code = String(params.arguments.code ?? "");
    if (code.includes("listBrowsers") && process.env.FAKE_CHECK === "silent") continue;
    if (code.includes("listBrowsers") && process.env.FAKE_CHECK) fail(id, process.env.FAKE_CHECK);
    else if (code.includes("listBrowsers"))
      setTimeout(() => reply(id, String(process.env.FAKE_BROWSERS !== "0")), Number(process.env.FAKE_CHECK_MS));
    else if (code.includes("markHandoff")) reply(id, "");
    else if (!code.includes("hang")) reply(id, `ran ${code}`);
  }
}
