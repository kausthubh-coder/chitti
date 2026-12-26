import { expect } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppState, ChatItemOf, ServerMessage } from "@chitti/core/protocol";
import { applyEvent, emptyState } from "@chitti/core/state.logic";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { afterConcurrentTest, reserveTestPort } from "../testFixtures.ts";
import { phoneOn } from "./callFixture.ts";
import { elevenLabsKey } from "./elevenLabsKey.ts";
import { FakeVoice } from "./fakeVoice.ts";
import type { Voice } from "./voice.ts";
import { createVoices } from "./voices.ts";

const serialCleanups: Array<() => void | Promise<void>> = [];

export async function closeAll() {
  for (const cleanup of serialCleanups.splice(0)) await cleanup();
}

export function boot(
  voices: Voice[] = [new FakeVoice()],
  ringMs = 5_000,
  home = mkdtempSync(join(tmpdir(), "chitti-calls-")),
  callJoinMs: number | undefined = 100,
  more: { callResumeMs?: number } = {},
  prepare: (harnesses: { codex: FakeHarness; claude: FakeHarness }) => void = () => {},
) {
  const reservation = reserveTestPort();
  const port = reservation.port;
  const harnesses = { codex: new FakeHarness("codex", 5), claude: new FakeHarness("claude", 5) };
  prepare(harnesses);
  const chitti = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    harnesses,
    voices: createVoices(() => voices),
    callKey: elevenLabsKey({ read: async () => null, write: async () => {}, clear: async () => {} }),
    callRingMs: ringMs,
    callAwayMs: 1_500,
    callJoinMs,
    ...more,
  });
  reservation.stop();
  const server = startHttp({
    port,
    host: "127.0.0.1",
    webDist: join(home, "no-web"),
    version: "test",
    chitti,
    whoIs: trustLocal,
  });
  let closed = false;
  const close = async () => {
    closed = true;
    server.stop(true);
    await chitti.close();
  };
  const idle = () => Object.values(chitti.log.state().bots).every((b) => !b.turn);
  afterConcurrentTest(
    async () => {
      if (closed) return;
      const deadline = Date.now() + 5_000;
      while (!idle() && Date.now() < deadline) await settle(20);
      await close();
    },
    (cleanup) => serialCleanups.push(cleanup),
  );
  const restart = async (how: { forAnUpdate?: boolean; prepare?: typeof prepare } = {}) => {
    if (how.forAnUpdate) await chitti.park();
    await close();
    return boot(undefined, ringMs, home, callJoinMs, more, how.prepare);
  };
  return { port, chitti, restart, voice: voices[0] as FakeVoice, harnesses, home };
}

export async function client(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  let state: AppState = emptyState();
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
      ws.send(JSON.stringify({ type: "command", commandId: `call-cmd-${++n}-${Math.random()}`, command })),
    state: () => state,
    async until(check: (s: AppState) => boolean) {
      const deadline = Date.now() + 10_000;
      while (!check(state)) {
        if (Date.now() > deadline) throw new Error(`timed out; state: ${JSON.stringify(state).slice(-1500)}`);
        await new Promise<void>((r) => {
          waiters.push(r);
          setTimeout(r, 25);
        });
      }
    },
  };
}

export const post = (port: number, path: string, body: unknown) =>
  fetch(`http://127.0.0.1:${port}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }).then(async (r) => ({ status: r.status, body: (await r.json()) as Record<string, unknown> }));

export const callOf = (s: AppState, botId: string) =>
  s.bots[botId]!.items.findLast((i): i is ChatItemOf<"call"> => i.kind === "call")!;

export async function withBot(port: number, botId = "school") {
  const c = await client(port);
  c.send({ type: "bot.create", id: botId, job: "Keeps track of classes.", apps: [] });
  await c.until((s) => Boolean(s.bots[botId]));
  return c;
}

export async function solAsks(
  port: number,
  chitti: ReturnType<typeof boot>["chitti"],
  botId: string,
  args: unknown,
  name = "confirm_action",
  agent: "worker" | "manager" = "worker",
) {
  const { url, token } = chitti.gateway.endpoint(botId, agent);
  const res = await fetch(url.replace(/^http:\/\/127\.0\.0\.1:\d+/, `http://127.0.0.1:${port}`), {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  return res.json();
}

export const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms));

export async function until(check: () => unknown, what = String(check)) {
  const deadline = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await settle(10);
  }
}

export type Phone = Awaited<ReturnType<typeof phoneOn>>;

export async function calling(port: number, voice: FakeVoice, assistant?: unknown) {
  const { body } = await post(port, "/api/calls", { botId: "school", ...(assistant ? { assistant } : {}) });
  expect(body.ok).toBe(true);
  const phone = await phoneOn(port, body.callId);
  if (!assistant) await until(() => voice.said.length === 1 && phone.state() === "listening", "the greeting");
  return { callId: body.callId as string, phone };
}

export async function says(voice: FakeVoice, phone: Phone, text: string) {
  const { heard } = voice;
  phone.talk();
  await until(() => voice.heard > heard, "his voice to arrive");
  voice.hears(text);
}

export const asked = (s: AppState) => s.bots.school!.items.flatMap((i) => (i.kind === "user" ? [i.text] : []));
export const replied = (s: AppState) => !s.bots.school!.turn && s.bots.school!.items.some((i) => i.kind === "bot");
export const lines = (s: AppState) => callOf(s, "school").lines.map((l) => [l.role, l.text]);

export const extensionEmail = (title: string) => ({
  action: "send",
  title,
  details: [{ label: "To", value: "Professor Lee" }],
  site: "https://mail.example.test",
});
