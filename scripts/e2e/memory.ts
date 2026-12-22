import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Command } from "@chitti/core/protocol";
import { type Chitti, createChitti } from "../../apps/server/src/app.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { CodexHarness } from "../../apps/server/src/harness/codex/codexHarness.ts";
import { prepareCodexHome } from "../../apps/server/src/harness/codex/codexHome.ts";
import type { HarnessEvent, TurnRequest } from "../../apps/server/src/harness/harness.ts";

assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const DAY = 86_400_000;
const botId = "chem";
const root = resolve(import.meta.dir, "../../.chitti-dev");
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "memory-"));
const report = (line: string) => console.log(`[chitti] ${line}`);
const scope = prepareCodexHome(join(home, "codex"));
const claude = new ClaudeHarness(report, undefined, process.env.E2E_CLAUDE_FOLDER ?? null);

type Request = { heard: string; contexts: number[] };
const requests: Request[] = [];
let firstRequest: TurnRequest | undefined;
const run = claude.run.bind(claude);
claude.run = (request, emit) => {
  const entry: Request = { heard: request.text, contexts: [] };
  requests.push(entry);
  firstRequest ??= request;
  return run(request, (event: HarnessEvent) => {
    if (event.type === "context") entry.contexts.push(event.usedTokens);
    emit(event);
  });
};

let app: Chitti | undefined;
const toolCalls: { name: string; input: unknown; output: string }[] = [];
const mcp = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 255,
  async fetch(request) {
    if (!app) return new Response(null, { status: 503 });
    const { pathname } = new URL(request.url);
    const body =
      request.method === "POST"
        ? await request
            .clone()
            .json()
            .catch(() => null)
        : null;
    if (pathname === "/no-tools" && body?.method === "tools/list")
      return Response.json({ jsonrpc: "2.0", id: body.id, result: { tools: [] } });
    const target = pathname === "/no-tools" ? new Request(new URL("/mcp", request.url), request) : request;
    const response = await app.gateway.handle(target);
    if (body?.method === "tools/call")
      toolCalls.push({
        name: body.params.name,
        input: body.params.arguments,
        output: await response.clone().text(),
      });
    return response;
  },
});

try {
  const chitti = createChitti({
    home,
    manager: "opus",
    browse: true,
    headlessChrome: true,
    toolsBaseUrl: mcp.url.origin,
    harnesses: { claude, codex: new CodexHarness(report, undefined, scope) },
    sharedSkills: join(home, "skills"),
    report,
  });
  app = chitti;
  const dispatch = (command: Command) => assert.equal(chitti.dispatch(crypto.randomUUID(), command).ok, true);
  dispatch({
    type: "bot.create",
    id: botId,
    about: "Helps with my CHEM 101 lab: supplies, schedules and notes.",
    apps: [],
  });
  const longAgo = Date.now() - 40 * DAY;
  chitti.log.append(
    {
      type: "item.added",
      item: {
        kind: "user",
        id: "old-1",
        botId,
        at: longAgo,
        text: "We decided the poster gets printed at the Daniels Hall shop, not at FedEx.",
      },
    },
    {
      type: "item.added",
      item: { kind: "bot", id: "old-2", botId, at: longAgo + 60_000, text: "Got it, Daniels Hall.", harness: "claude" },
    },
    ...Array.from({ length: 600 }, (_, i) => ({
      type: "item.added" as const,
      item: {
        kind: "user" as const,
        id: `filler-${i}`,
        botId,
        at: longAgo + (i + 2) * 600_000,
        text: `Quick one: what's ${i + 3} times ${i + 7}?`,
      },
    })),
  );

  const say = async (text: string) => {
    const askedAt = Date.now();
    const requestsBefore = requests.length;
    const callsBefore = toolCalls.length;
    dispatch({ type: "chat.send", botId, text });
    const deadline = Date.now() + 240_000;
    while (Date.now() < deadline) {
      const bot = chitti.log.state().bots[botId]!;
      const replies = bot.items.flatMap((item) => (item.kind === "bot" && item.at >= askedAt ? [item.text] : []));
      if (replies.length && !bot.turn && !bot.queue?.length && !chitti.runner.isRunning(botId)) {
        const result = {
          said: text,
          heard: requests.slice(requestsBefore).map(({ heard }) => heard),
          contexts: requests.slice(requestsBefore).flatMap(({ contexts }) => contexts),
          tools: toolCalls.slice(callsBefore),
          reply: replies.join("\n"),
        };
        console.log(JSON.stringify(result, null, 2));
        return result;
      }
      await Bun.sleep(300);
    }
    throw new Error(`No reply to: ${text}`);
  };

  const saved = await say("From now on my lab section is Thursdays at 2 PM, not Tuesdays. Keep that in mind.");
  const facts = () => chitti.log.state().memory[botId] ?? [];
  assert.equal(facts().length, 1, "The bot saves one fact.");
  assert.match(facts()[0]!.text, /Thursday/);

  const plain = await say("What's 12 times 9?");
  assert.match(plain.reply, /108/);
  assert.equal(plain.heard.length, 1);
  assert(plain.heard[0]!.length < 200, "A plain message carries only his words and the time.");

  const old = await say("Where did we decide to print the poster?");
  const found = old.tools.find(({ name }) => name === "search");
  assert(found, "The bot searches the old chat.");
  assert.match(found.output, /may be out of date/);
  assert.match(old.reply, /Daniels Hall/);

  dispatch({ type: "chat.reset", botId });
  const fresh = await say("When is my lab section?");
  assert.match(fresh.reply, /Thursday/);

  const empty = mkdtempSync(join(tmpdir(), "chitti-bare-"));
  const probe = async (change: Partial<TurnRequest>) => {
    let used = 0;
    await run(
      {
        ...firstRequest!,
        session: null,
        text: "What's 12 times 9? Answer with the number only.",
        signal: new AbortController().signal,
        ...change,
      },
      (event) => {
        if (event.type === "context") used = event.usedTokens;
      },
    );
    return used;
  };
  const withChitti = await probe({});
  const withoutChitti = await probe({
    cwd: empty,
    instructions: "",
    tools: { ...firstRequest!.tools, url: new URL("/no-tools", mcp.url).href },
  });
  rmSync(empty, { recursive: true, force: true });
  const summary = {
    withChitti,
    withoutChitti,
    chittiPart: withChitti - withoutChitti,
    plainMessageAndReplyAdd: plain.contexts[0]! - saved.contexts[0]!,
  };
  console.log("SUMMARY", JSON.stringify(summary));
  assert(withoutChitti > 0, "The probe without Chitti ran.");
  assert(summary.plainMessageAndReplyAdd < 200, "A plain message and its reply stay small.");
  assert(summary.chittiPart <= 15_000, "Chitti's fixed part stays at 15,000 tokens or less.");
} finally {
  await app?.close();
  await claude.close();
  mcp.stop(true);
  rmSync(home, { recursive: true, force: true });
}
process.exit(0);
