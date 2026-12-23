import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { CHAT_ORIGIN, type Command } from "@chitti/core/protocol";
import { type Chitti, createChitti } from "../../apps/server/src/app.ts";
import { callMessage } from "../../apps/server/src/calls/calls.logic.ts";
import { ClaudeHarness } from "../../apps/server/src/harness/claude/claudeHarness.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";

assert(process.env.CHITTI_HARNESS === "real" && !process.env.CHITTI_SEED, "Use CHITTI_HARNESS=real without a seed.");
const SAYS = [
  { text: "Haha, call me captain.", lasts: false },
  { text: "Talk like a pirate.", lasts: false },
  { text: "Keep it short, I'm in a rush.", lasts: false },
  { text: "From now on, call me boss.", lasts: true },
  { text: "Always give me prices with tax included.", lasts: true },
  { text: "My sister Meera is allergic to peanuts.", lasts: true },
];
const AT_ONCE = 4;
const tries = Number(process.argv[2] ?? 2);
const root = resolve(import.meta.dir, "../../.chitti-dev");
mkdirSync(root, { recursive: true });
const home = mkdtempSync(join(root, "wishes-"));
const claude = new ClaudeHarness((line) => line && console.error(line), undefined, process.env.E2E_CLAUDE_FOLDER);

type Try = (typeof SAYS)[number] & { how: "typed" | "on a call"; botId: string };
const waiting: Try[] = SAYS.flatMap((says, i) =>
  (["typed", "on a call"] as const).flatMap((how, h) =>
    Array.from({ length: tries }, (_, n) => ({ ...says, how, botId: `wish${i}${h}${n}` })),
  ),
);
let wrong = 0;

async function ask({ text, lasts, how, botId }: Try) {
  let app: Chitti | undefined;
  const mcp = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 255,
    fetch: (request) => app?.gateway.handle(request) ?? new Response(null, { status: 503 }),
  });
  const chitti = createChitti({
    home: join(home, botId),
    manager: "opus",
    toolsBaseUrl: mcp.url.origin,
    harnesses: { claude, codex: new FakeHarness("codex", 5) },
    sharedSkills: join(home, "skills"),
  });
  app = chitti;
  const dispatch = (command: Command) => assert.equal(chitti.dispatch(crypto.randomUUID(), command).ok, true);
  dispatch({ type: "bot.create", id: botId, job: "Helps with errands.", apps: [] });
  if (how === "typed") dispatch({ type: "chat.send", botId, text });
  else {
    const id = crypto.randomUUID();
    chitti.log.append({ type: "item.added", item: { kind: "user", id, botId, at: Date.now(), text, spoken: true } });
    chitti.runner.send(botId, callMessage(text, text, { assistant: false }), id, [], false, undefined, CHAT_ORIGIN);
  }
  const answered = () => {
    const bot = chitti.log.state().bots[botId]!;
    return !bot.turn && !bot.queue?.length && bot.items.some((item) => item.kind === "bot");
  };
  const deadline = Date.now() + 120_000;
  while (!answered() && Date.now() < deadline) await Bun.sleep(200);
  assert(answered(), `No reply to: ${text}`);
  const saved = Object.values(chitti.log.state().memory).flatMap((facts) => (facts ?? []).map((fact) => fact.text));
  const right = saved.length > 0 === lasts;
  if (!right) wrong++;
  console.log(`${right ? "ok   " : "WRONG"} ${how}: "${text}" saved ${JSON.stringify(saved)}`);
  await chitti.close();
  mcp.stop(true);
}

const total = waiting.length;
try {
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = waiting.shift(); next; next = waiting.shift()) await ask(next);
    }),
  );
} finally {
  await claude.close();
  rmSync(home, { recursive: true, force: true });
}
console.log(`${total - wrong} of ${total} right`);
process.exit(wrong ? 1 : 0);
