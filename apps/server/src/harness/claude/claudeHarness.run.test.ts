import { expect, mock, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnRequest } from "../harness.ts";

type Prompt = AsyncIterable<{ message: { content: unknown } }>;
type Call = { resume: string | undefined; prompts: unknown[] };

const calls: Call[] = [];
let started = () => {};
let release = Promise.resolve();

mock.module("@anthropic-ai/claude-agent-sdk", () => ({
  query: ({ prompt, options }: { prompt: Prompt; options: { resume?: string } }) =>
    (async function* () {
      const call: Call = { resume: options.resume, prompts: [] };
      calls.push(call);
      const session = options.resume ?? "fresh-session";
      for await (const m of prompt) {
        call.prompts.push(m.message.content);
        yield { type: "system", subtype: "init", session_id: session };
        if (call.prompts.length === 1) {
          started();
          await release;
          continue;
        }
        yield { type: "result", subtype: "success", session_id: session };
      }
    })(),
}));

const { ClaudeHarness } = await import("./claudeHarness.ts");

const request = (session: string | null, signal: AbortSignal): TurnRequest => ({
  session,
  cwd: mkdtempSync(join(tmpdir(), "chitti-claude-run-")),
  instructions: "",
  text: "Draft the email",
  images: [],
  tools: { url: "http://127.0.0.1:1/mcp", token: "t" },
  browser: null,
  signal,
});

test("an update reaches a resumed Claude session while its turn runs", async () => {
  calls.length = 0;
  const harness = new ClaudeHarness();
  const running = new Promise<void>((resolve) => (started = resolve));
  let go = () => {};
  release = new Promise<void>((resolve) => (go = resolve));
  const turn = harness.run(request("opus-worker-session", new AbortController().signal), () => {});
  await running;
  expect(await harness.steer("opus-worker-session", "Also cc his advisor", [])).toBe(true);
  go();
  expect(await turn).toEqual({ session: "opus-worker-session", status: "completed", error: null });
  expect(calls).toEqual([{ resume: "opus-worker-session", prompts: ["Draft the email", "Also cc his advisor"] }]);
});

test("a turn stopped before it starts never reaches Claude", async () => {
  calls.length = 0;
  const controller = new AbortController();
  controller.abort();
  const result = await new ClaudeHarness().run(request("opus-worker-session", controller.signal), () => {});
  expect(result).toEqual({ session: "opus-worker-session", status: "interrupted", error: null });
  expect(calls).toEqual([]);
});
