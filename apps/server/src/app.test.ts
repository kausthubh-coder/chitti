import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppState, ServerMessage } from "@chitti/core/protocol";
import { applyEvent } from "@chitti/core/state.logic";
import { createChitti } from "./app.ts";
import { FakeHarness } from "./harness/fakeHarness.ts";
import { startHttp } from "./http/server.ts";

const running: { stop: () => void; close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) {
    r.stop();
    await r.close();
  }
});

function boot() {
  const home = mkdtempSync(join(tmpdir(), "chitti-app-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const chitti = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    harnesses: { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) },
  });
  const server = startHttp({ port, host: "127.0.0.1", webDist: join(home, "no-web"), version: "test", chitti });
  running.push({ stop: () => server.stop(true), close: () => chitti.close() });
  return { home, port };
}

async function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  let state: AppState = { seq: 0, bots: {} };
  const waiters: (() => void)[] = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as ServerMessage;
    if (m.type === "snapshot") state = m.state;
    if (m.type === "event") state = applyEvent(state, m.event);
    for (const w of waiters.splice(0)) w();
  };
  await new Promise((r) => (ws.onopen = r));
  ws.send(JSON.stringify({ type: "hello", after: 0 }));
  let n = 0;
  return {
    send: (command: unknown) =>
      ws.send(JSON.stringify({ type: "command", commandId: `test-cmd-${++n}-${Math.random()}`, command })),
    state: () => state,
    async until(check: (s: AppState) => boolean) {
      const deadline = Date.now() + 5000;
      while (!check(state)) {
        if (Date.now() > deadline) throw new Error(`timed out; state: ${JSON.stringify(state).slice(0, 600)}`);
        await new Promise<void>((r) => {
          waiters.push(r);
          setTimeout(r, 50);
        });
      }
    },
    close: () => ws.close(),
  };
}

test("a bot answers a message through the routed harness, and a second client sees the same chat", async () => {
  const { port } = boot();
  const a = await client(port);
  a.send({ type: "bot.create", id: "writer", about: "Writes things.", apps: [] });
  await a.until((s) => Boolean(s.bots.writer));
  a.send({ type: "chat.send", botId: "writer", text: "Draft a reply to Professor Lee's email" });
  await a.until((s) => s.bots.writer!.items.some((i) => i.kind === "bot") && !s.bots.writer!.turn);

  const reply = a.state().bots.writer!.items.find((i) => i.kind === "bot");
  expect(reply).toMatchObject({ text: "(claude) Got it: Draft a reply to Professor Lee's email", harness: "claude" });

  const b = await client(port);
  await b.until((s) => s.seq === a.state().seq);
  expect(b.state().bots.writer!.items.map((i) => i.kind)).toEqual(["user", "steps", "bot"]);
  expect(b.state().bots.writer!.items.find((i) => i.kind === "steps")).toMatchObject({ open: false });
  a.close();
  b.close();
});

test("a question card waits for his answer and the bot continues with it", async () => {
  const { port } = boot();
  const c = await client(port);
  c.send({ type: "bot.create", id: "inbox", about: "", apps: [] });
  await c.until((s) => Boolean(s.bots.inbox));
  c.send({ type: "chat.send", botId: "inbox", text: "ask: Unsubscribe from which? | Medium, LinkedIn, Keep them all" });
  await c.until((s) => s.bots.inbox!.items.some((i) => i.kind === "card"));
  const card = c.state().bots.inbox!.items.find((i) => i.kind === "card")!;
  expect(card).toMatchObject({
    card: {
      type: "question",
      options: [{ key: "A", label: "Medium" }, { key: "B" }, { key: "C", label: "Keep them all" }],
    },
  });

  c.send({ type: "card.answer", botId: "inbox", itemId: card.id, answer: { type: "option", key: "B" } });
  await c.until((s) => !s.bots.inbox!.turn && s.bots.inbox!.items.some((i) => i.kind === "bot"));
  const texts = c.state().bots.inbox!.items.flatMap((i) => (i.kind === "user" || i.kind === "bot" ? [i.text] : []));
  expect(texts.slice(-2)).toEqual(["B. LinkedIn", "Kausthubh picked B: LinkedIn."]);
  c.close();
});

test("requests from outside the tailnet are refused", async () => {
  const { port } = boot();
  const res = await fetch(`http://127.0.0.1:${port}/api/state`);
  expect(res.status).toBe(200);
  const mcp = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST", body: "{}" });
  expect(mcp.status).toBe(401);
});
