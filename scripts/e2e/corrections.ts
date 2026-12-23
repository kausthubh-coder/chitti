import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import type { HarnessEvent } from "../../apps/server/src/harness/harness.ts";

type Case = { name: string; correct?: "during step 2" | "after step 2" | "during the answer"; twice?: boolean };
type Rpc = { id?: number; method: string; params: { protocolVersion: string; arguments: { n: number } } };

const CASES: Case[] = [
  { name: "a correction during a tool call", correct: "during step 2" },
  { name: "a correction between tool calls", correct: "after step 2" },
  { name: "a correction in the middle of the answer", correct: "during the answer" },
  { name: "two corrections close together", correct: "during step 2", twice: true },
  { name: "a helper that leaves a command running" },
];
const root = resolve(import.meta.dir, "../../.chitti-dev");
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "corrections-"));

async function check({ name, correct, twice }: Case) {
  const startedAt = Date.now();
  const steps: number[] = [];
  const texts: { text: string; stepsBefore: number }[] = [];
  const story: string[] = [];
  const note = (line: string) => story.push(`${((Date.now() - startedAt) / 1000).toFixed(1)} s ${line}`);
  const harness = new ClaudeHarness(note, null, process.env.E2E_CLAUDE_FOLDER ?? null);
  let session = "";
  let corrected = false;
  let taken = true;
  const send = async (text: string) => {
    const accepted = await harness.steer(session, text, []);
    taken &&= accepted;
    note(`correction ${accepted ? "taken" : "refused"}`);
  };
  const sendCorrections = async () => {
    if (corrected) return;
    corrected = true;
    await send(
      "Correction: call `step` with n=77 before you answer, and make the last word of your one reply PLUM instead.",
    );
    if (!twice) return;
    await Bun.sleep(300);
    await send("One more thing: also call `step` with n=88 before you answer.");
  };
  const tools = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const { id, method, params } = (await request.json()) as Rpc;
      if (id === undefined) return new Response(null, { status: 202 });
      const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
      if (method === "initialize")
        return reply({
          protocolVersion: params.protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: "chitti", version: "1" },
        });
      if (method === "tools/list")
        return reply({
          tools: [
            {
              name: "step",
              description: "Does one numbered step.",
              inputSchema: { type: "object", properties: { n: { type: "integer" } }, required: ["n"] },
            },
          ],
        });
      if (method !== "tools/call") return reply({});
      const { n } = params.arguments;
      steps.push(n);
      note(`step ${n}`);
      const slow = n === 2 && correct === "during step 2";
      if (slow) setTimeout(sendCorrections, 500);
      if (n === 2 && correct === "after step 2") setTimeout(sendCorrections, 60);
      await Bun.sleep(slow ? 2000 : 30);
      return reply({ content: [{ type: "text", text: `Step ${n} done.` }] });
    },
  });
  const words = correct === "during the answer" ? 600 : 120;
  const result = await harness.run(
    {
      session: null,
      cwd: mkdtempSync(join(home, "bot-")),
      instructions: "You are in a test. Follow the message exactly.",
      text: correct
        ? `Call the chitti tool \`step\` with n=1, then n=2, then n=3, one call at a time. Then reply with a ${words}-word description of a garden that ends with the word FINISHED. Say nothing before that reply.`
        : "Use Bash with run_in_background true to run: sleep 12; echo finished > late.txt. Then, without waiting for it, reply with exactly: REPORT ORCHID-7",
      images: [],
      effort: "low",
      tools: { url: tools.url.href, token: "t", agent: correct ? "manager" : "opus" },
      browser: null,
      signal: new AbortController().signal,
    },
    (event: HarnessEvent) => {
      if (event.type === "session") session = event.session;
      if (event.type !== "text") return;
      if (!event.done && correct === "during the answer" && event.text.length > 80) void sendCorrections();
      if (!event.done) return;
      texts.push({ text: event.text.trim(), stepsBefore: steps.length });
      note(`text ending in ${JSON.stringify(event.text.trim().slice(-30))}`);
    },
  );
  tools.stop(true);
  note(result.status);
  const expected = correct ? [77, ...(twice ? [88] : [])] : [];
  const ok =
    result.status === "completed" &&
    taken &&
    expected.every((n) => steps.includes(n)) &&
    new Set(steps).size === steps.length &&
    texts.length > 0 &&
    texts.slice(0, -1).every(({ stepsBefore }) => stepsBefore < steps.length) &&
    (correct ? /PLUM\W*$/i : /^REPORT ORCHID-7$/).test(texts.at(-1)!.text);
  console.log(`${ok ? "ok" : "FAILED"} ${name}\n  ${story.join("\n  ")}`);
  return ok;
}

const passed = await Promise.all(CASES.map(check));
rmSync(home, { recursive: true, force: true });
process.exit(passed.every(Boolean) ? 0 : 1);
