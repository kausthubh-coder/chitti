import { afterEach, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appDraft } from "@chitti/core/testRules";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { reserveTestPort } from "../testFixtures.ts";
import { startHttp } from "./server.ts";
import { tailscaleWhoIs } from "./whoIs.ts";

const running: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of running.splice(0)) await stop();
});

const HIM = "kausthubh@example.com";

const PROXY = `
const target = process.env.TARGET;
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);
    const headers = new Headers(req.headers);
    headers.delete("host");
    headers.set("tailscale-user-login", ${JSON.stringify(HIM)});
    const body = req.method === "GET" ? undefined : await req.arrayBuffer();
    return fetch(target + url.pathname + url.search, { method: req.method, headers, body });
  },
});
console.log(server.port);
`;

async function startProxy(target: string) {
  const child = Bun.spawn(["bun", "-e", PROXY], {
    env: { ...process.env, TARGET: target },
    stdout: "pipe",
    stderr: "pipe",
  });
  running.push(async () => {
    child.kill();
    await child.exited;
  });
  const reader = child.stdout.getReader();
  let text = "";
  while (!text.includes("\n")) {
    const chunk = await reader.read();
    if (chunk.done) throw new Error(`the test proxy exited: ${await new Response(child.stderr).text()}`);
    text += new TextDecoder().decode(chunk.value);
  }
  reader.releaseLock();
  return { pid: child.pid, url: `http://127.0.0.1:${Number(text.trim())}` };
}

async function boot() {
  const home = mkdtempSync(join(tmpdir(), "chitti-whois-"));
  const reservation = reserveTestPort();
  const port = reservation.port;
  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const chitti = createChitti({ home, toolsBaseUrl: `http://127.0.0.1:${port}`, harnesses });
  const direct = `http://127.0.0.1:${port}`;
  const proxy = await startProxy(direct);
  reservation.stop();
  const server = startHttp({
    port,
    host: "127.0.0.1",
    webDist: join(home, "no-web"),
    version: "test",
    chitti,
    whoIs: tailscaleWhoIs(port, async (pid) => pid === proxy.pid),
  });
  running.push(async () => {
    server.stop(true);
    await chitti.close();
  });
  return { chitti, direct, proxy: proxy.url };
}

async function until(check: () => boolean) {
  for (let i = 0; i < 200 && !check(); i++) await Bun.sleep(10);
  expect(check()).toBe(true);
}

const command = (base: string, command: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ commandId: crypto.randomUUID(), command }),
  });

const signOut = (base: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/sign-ins/sign-out`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-chitti": "1", ...headers },
    body: JSON.stringify({ botId: "infra" }),
  });

test("a program on this Mac can't act as him, with or without a forged Tailscale header; Tailscale's proxy can", async () => {
  const { chitti, direct, proxy } = await boot();
  chitti.dispatch(crypto.randomUUID(), { type: "bot.create", id: "infra", job: "", apps: [] });
  chitti.dispatch(crypto.randomUUID(), {
    type: "chat.send",
    botId: "infra",
    text: "approve: Pay $12.20 to Cloudflare?",
  });
  await until(() => Boolean(chitti.log.state().bots.infra?.items.some((i) => i.kind === "card")));
  const card = chitti.log.state().bots.infra!.items.find((i) => i.kind === "card")!;
  const approve = { type: "card.answer", botId: "infra", itemId: card.id, answer: { type: "approve" } };
  const draft = { ...appDraft("gmail", "send", "does"), botId: "infra" };
  const rule = { type: "rule.save", draft };
  const forged = { "tailscale-user-login": HIM };

  for (const headers of [{}, forged]) {
    const answered = await command(direct, approve, headers);
    expect(answered.status).toBe(403);
    expect(await answered.text()).toBe("Chitti only answers to you on the tailnet.");
    expect((await command(direct, rule, headers)).status).toBe(403);
    expect((await signOut(direct, headers)).status).toBe(403);
    expect((await fetch(`${direct}/api/state`, { headers })).status).toBe(403);
    expect((await fetch(`${direct}/api/me`, { headers })).status).toBe(403);
    expect((await fetch(`${direct}/ws`, { headers })).status).toBe(403);
  }
  expect(chitti.log.state().bots.infra!.items.find((i) => i.id === card.id)).toMatchObject({ answer: null });
  expect(chitti.log.state().rules).toEqual({});

  expect(
    await (await fetch(`${proxy}/api/me`, { headers: { "tailscale-user-login": "someone@else" } })).json(),
  ).toEqual({
    user: HIM,
  });
  expect(await (await signOut(proxy)).json()).toEqual({ ok: false, error: "Pick a bot and a site." });
  expect(await (await command(proxy, rule)).json()).toMatchObject({ ok: true });
  expect(Object.values(chitti.log.state().rules)).toEqual([
    { ...draft, id: expect.any(String), savedAt: expect.any(Number) },
  ]);
  expect(await (await command(proxy, approve)).json()).toMatchObject({ ok: true });
  expect(chitti.log.state().bots.infra!.items.find((i) => i.id === card.id)).toMatchObject({
    answer: { type: "approve" },
  });
  await until(() => {
    const infra = chitti.log.state().bots.infra!;
    return !infra.turn && infra.items.filter((i) => i.kind === "bot").length === 2;
  });
});

test("bots still reach their tools with their own token, and health answers anyone", async () => {
  const { chitti, direct } = await boot();
  chitti.dispatch(crypto.randomUUID(), { type: "bot.create", id: "infra", job: "", apps: [] });
  const { token } = chitti.gateway.endpoint("infra");
  const listed = await fetch(`${direct}/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  expect(listed.status).toBe(200);
  expect(((await listed.json()) as { result: { tools: unknown[] } }).result.tools.length).toBeGreaterThan(0);
  expect((await fetch(`${direct}/mcp`, { method: "POST", body: "{}" })).status).toBe(401);
  expect(await (await fetch(`${direct}/api/health`)).json()).toEqual({
    ok: true,
    version: "test",
    seq: chitti.log.state().seq,
    busy: [],
  });
});
