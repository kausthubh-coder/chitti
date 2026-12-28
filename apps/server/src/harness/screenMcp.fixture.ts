import { appendFileSync } from "node:fs";
import { noBrowser } from "../browser/noBrowser.logic.ts";

const lines = process.env.FAKE_RUNTIME_LOG!;
const reply = (id: unknown, text: string, isError = false) =>
  process.stdout.write(
    `${JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError } })}\n`,
  );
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
    if (code === "no-browser") reply(id, noBrowser("no answer in 10 seconds"), true);
    else if (!code.includes("hang")) reply(id, `ran ${code}`);
  }
}
