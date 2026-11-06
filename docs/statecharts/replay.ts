import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppState, ServerMessage } from "../../packages/core/src/protocol.ts";
import { applyEvent, emptyState } from "../../packages/core/src/state.logic.ts";
import { createChitti } from "../../apps/server/src/app.ts";
import { FakeHarness } from "../../apps/server/src/harness/fakeHarness.ts";
import { startHttp } from "../../apps/server/src/http/server.ts";
import { trustLocal } from "../../apps/server/src/http/whoIs.ts";

const running: { stop: () => void; close: () => Promise<void> }[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) {
    r.stop();
    await r.close();
  }
});

function boot(harnesses: any) {
  const home = mkdtempSync(join(tmpdir(), "chitti-replay-"));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const chitti = createChitti({ home, toolsBaseUrl: `http://127.0.0.1:${port}`, harnesses });
  const server = startHttp({ port, host: "127.0.0.1", webDist: join(home, "no-web"), version: "test", chitti, whoIs: trustLocal });
  running.push({ stop: () => server.stop(true), close: () => chitti.close() });
  return { home, port, chitti, harnesses };
}
const fakes = (sol = 2000, stop = 0, opus = 5) => ({
  codex: new FakeHarness("codex", sol, stop),
  claude: new FakeHarness("claude", opus, stop),
});
async function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  let state: AppState = emptyState();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data)) as ServerMessage;
    if (m.type === "snapshot") state = m.state;
    if (m.type === "event") state = applyEvent(state, m.event);
  };
  await new Promise((r) => (ws.onopen = r));
  ws.send(JSON.stringify({ type: "hello", after: 0 }));
  let n = 0;
  return {
    send: (command: unknown) =>
      ws.send(JSON.stringify({ type: "command", commandId: `r-${++n}-${Math.random()}`, command })),
    state: () => state,
    async until(check: (s: AppState) => boolean, what = "") {
      const deadline = Date.now() + 8000;
      while (!check(state)) {
        if (Date.now() > deadline) throw new Error(`timed out waiting: ${what}`);
        await Bun.sleep(10);
      }
    },
    close: () => ws.close(),
  };
}
async function bots(c: Awaited<ReturnType<typeof client>>, ...ids: string[]) {
  for (const id of ids) c.send({ type: "bot.create", id, about: "", apps: ["plugin.handoff"] });
  await c.until((s) => ids.every((id) => s.bots[id]), "bots");
}
const heard = (h: any) => [...h.codex.heard, ...h.claude.heard] as string[];

test("CONTROL: give back with no message: manager hears the worker was cut off", async () => {
  const b = boot(fakes());
  const c = await client(b.port);
  await bots(c, "school");
  c.send({ type: "chat.send", botId: "school", text: "work: list what's due" });
  await c.until((s) => Boolean(s.bots.school!.works?.length), "worker");
  c.send({ type: "screen.take", botId: "school", itemId: null, screen: "tab" });
  await c.until((s) => s.leases["browser:school"]?.holder === "you", "lease");
  await c.until((s) => !s.bots.school!.works?.length, "abort lands");
  c.send({ type: "screen.give", botId: "school", heldMs: 500 });
  await c.until((s) => heard(b.harnesses).some((t) => t.includes("given it back")), "resume");
  expect(heard(b.harnesses).some((t) => t.includes("stopped in the middle"))).toBe(true);
  c.close();
}, 20000);
