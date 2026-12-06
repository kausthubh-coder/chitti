import { afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { customFetch, exportJWK, generateKeyPair, type JWK, type JWTPayload, SignJWT } from "jose";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "./server.ts";
import { ACCESS_ASSERTION, cloudflareAccessWhoIs } from "./whoIs.ts";

const publicHost = "chitti.example.test";
const origin = `https://${publicHost}`;
const email = "chitti-user@example.test";
const config = {
  issuer: "https://chitti-test.cloudflareaccess.com",
  audience: "chitti-test-audience",
  emails: new Set([email]),
  publicHost,
};
const peer = { address: "127.0.0.1", port: 40000 };
const running: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  setSystemTime();
  for (const stop of running.splice(0).reverse()) await stop();
});

async function signingKey(kid: string) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  return { privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" } };
}

const first = signingKey("current");
const second = signingKey("next");
type SigningKey = Awaited<ReturnType<typeof signingKey>>;

function claims(): JWTPayload {
  const now = Math.floor(Date.now() / 1000);
  return { iss: config.issuer, aud: [config.audience], exp: now + 60, nbf: now - 1, email };
}

function sign(key: SigningKey, overrides: Partial<JWTPayload> = {}, kid = key.jwk.kid) {
  return new SignJWT({ ...claims(), ...overrides }).setProtectedHeader({ alg: "RS256", kid }).sign(key.privateKey);
}

function keysServer(
  key: JWK,
  options?: {
    cooldownDuration?: number;
    timeoutDuration?: number;
    response?: (req: Request) => Response | Promise<Response>;
  },
) {
  const requests: string[] = [];
  let keys = [key];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      if (new URL(req.url).pathname !== "/cdn-cgi/access/certs") return new Response(null, { status: 404 });
      return options?.response?.(req) ?? Response.json({ keys });
    },
  });
  running.push(() => server.stop(true));
  const whoIs = cloudflareAccessWhoIs(config, {
    [customFetch]: (url, init) => {
      requests.push(String(url));
      return fetch(new URL(new URL(url).pathname, server.url), init);
    },
    cooldownDuration: options?.cooldownDuration,
    timeoutDuration: options?.timeoutDuration,
  });
  return {
    whoIs,
    requests,
    rotate(next: SigningKey) {
      keys = [next.jwk, key];
    },
  };
}

const request = (token?: string) =>
  new Request(origin, { headers: token ? { [ACCESS_ASSERTION]: token } : { cookie: "CF_Authorization=ignored" } });

test("Access returns the allow-listed email and token expiry and reuses cached keys", async () => {
  const key = await first;
  const { whoIs, requests } = keysServer(key.jwk);
  const exp = Math.floor(Date.now() / 1000) + 60;
  const req = request(await sign(key, { exp }));
  expect(await whoIs(req, peer)).toEqual({ user: email, route: "access", exp });
  expect(await whoIs(req, peer)).toEqual({ user: email, route: "access", exp });
  expect(requests).toEqual([`${config.issuer}/cdn-cgi/access/certs`]);
});

test("Access requires an assertion header and a loopback TCP peer", async () => {
  const key = await first;
  const { whoIs, requests } = keysServer(key.jwk);
  const req = request(await sign(key));
  expect(await whoIs(request(), peer)).toBeNull();
  expect(await whoIs(req, { address: "192.0.2.11", port: peer.port })).toBeNull();
  expect(await whoIs(req, null)).toBeNull();
  expect(requests).toEqual([]);
});

test("Access rejects a bad signature", async () => {
  const key = await first;
  const { whoIs } = keysServer(key.jwk);
  const forged = await sign(await second, {}, key.jwk.kid);
  expect(await whoIs(request(forged), peer)).toBeNull();
});

test("Access rejects a valid RS384 signature when the JWKS key has no algorithm", async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS384");
  const { kty, n, e } = await exportJWK(publicKey);
  const kid = "rsa-without-alg";
  const { whoIs } = keysServer({ kty, n, e, kid, use: "sig" });
  const token = await new SignJWT(claims()).setProtectedHeader({ alg: "RS384", kid }).sign(privateKey);
  expect(await whoIs(request(token), peer)).toBeNull();
});

const rejectedClaims: [string, () => Partial<JWTPayload>][] = [
  ["a wrong audience", () => ({ aud: ["other-app"] })],
  ["a wrong issuer", () => ({ iss: "https://other-team.cloudflareaccess.com" })],
  ["an assertion expired beyond clock tolerance", () => ({ exp: Math.floor(Date.now() / 1000) - 60 })],
  ["no expiry", () => ({ exp: undefined })],
  ["a future not-before time", () => ({ nbf: Math.floor(Date.now() / 1000) + 60 })],
  ["an email outside the allow list", () => ({ email: "other@example.test" })],
];
for (const [reason, overrides] of rejectedClaims) {
  test(`Access rejects ${reason}`, async () => {
    const key = await first;
    const { whoIs } = keysServer(key.jwk);
    expect(await whoIs(request(await sign(key, overrides())), peer)).toBeNull();
  });
}

test("Access accepts an assertion without an optional not-before claim", async () => {
  const key = await first;
  const { whoIs } = keysServer(key.jwk);
  expect((await whoIs(request(await sign(key, { nbf: undefined })), peer))?.user).toBe(email);
});

test("Access allows 30 seconds of clock skew for expiry and not-before", async () => {
  const key = await first;
  const { whoIs } = keysServer(key.jwk);
  const now = Math.floor(Date.now() / 1000);
  setSystemTime(new Date(now * 1000));
  expect((await whoIs(request(await sign(key, { exp: now - 29 })), peer))?.user).toBe(email);
  expect((await whoIs(request(await sign(key, { nbf: now + 30 })), peer))?.user).toBe(email);
  expect(await whoIs(request(await sign(key, { exp: now - 31 })), peer)).toBeNull();
  expect(await whoIs(request(await sign(key, { nbf: now + 31 })), peer)).toBeNull();
});

test("an unknown key ID refreshes the JWKS and accepts a rotated key", async () => {
  const key = await first;
  const rotated = await second;
  const { whoIs, requests, rotate } = keysServer(key.jwk, { cooldownDuration: 1_000 });
  expect((await whoIs(request(await sign(key)), peer))?.user).toBe(email);
  rotate(rotated);
  await Bun.sleep(1_050);
  const req = request(await sign(rotated));
  expect((await whoIs(req, peer))?.user).toBe(email);
  expect((await whoIs(req, peer))?.user).toBe(email);
  expect(requests).toEqual([`${config.issuer}/cdn-cgi/access/certs`, `${config.issuer}/cdn-cgi/access/certs`]);
});

test("Access rejects an assertion when the JWKS endpoint returns 500", async () => {
  const key = await first;
  const { whoIs, requests } = keysServer(key.jwk, { response: () => new Response(null, { status: 500 }) });
  expect(await whoIs(request(await sign(key)), peer)).toBeNull();
  expect(requests).toHaveLength(1);
});

test("Access times out and rejects an assertion when the JWKS endpoint hangs", async () => {
  const key = await first;
  const { whoIs, requests } = keysServer(key.jwk, {
    timeoutDuration: 100,
    response: () => new Promise(() => {}),
  });
  expect(await whoIs(request(await sign(key)), peer)).toBeNull();
  expect(requests).toHaveLength(1);
}, 2_000);

test("the default JWKS cooldown bounds fetches during a flood of 50 unknown key IDs", async () => {
  const key = await first;
  const { whoIs, requests } = keysServer(key.jwk);
  expect((await whoIs(request(await sign(key)), peer))?.user).toBe(email);
  await Bun.sleep(1_050);
  for (let i = 0; i < 50; i++) {
    expect(await whoIs(request(await sign(key, {}, crypto.randomUUID())), peer)).toBeNull();
  }
  expect(requests).toHaveLength(1);
});

async function boot() {
  const key = await first;
  const { whoIs } = keysServer(key.jwk);
  const home = mkdtempSync(join(tmpdir(), "chitti-access-"));
  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const chitti = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses });
  const server = startHttp({
    port: 0,
    host: "127.0.0.1",
    webDist: join(home, "web"),
    version: "test",
    chitti,
    whoIs: async () => null,
    access: { publicHost, whoIs },
  });
  running.push(async () => {
    server.stop(true);
    await chitti.close();
    rmSync(home, { recursive: true, force: true });
  });
  expect(chitti.dispatch(crypto.randomUUID(), { type: "bot.create", id: "infra", about: "", apps: [] }).ok).toBe(true);
  return {
    chitti,
    server,
    publicHeaders: { host: publicHost, [ACCESS_ASSERTION]: await sign(key), origin },
    accessHeaders: async (exp: number) => ({ host: publicHost, [ACCESS_ASSERTION]: await sign(key, { exp }), origin }),
  };
}

test("the public host authenticates the chat API, checks the HTTPS origin and prevents shared caching", async () => {
  const { chitti, server, publicHeaders } = await boot();
  const me = await fetch(new URL("/api/me", server.url), { headers: publicHeaders });
  expect(me.status).toBe(200);
  expect(await me.json()).toEqual({ user: email });
  expect(me.headers.get("cache-control")).toBe("no-store");
  const chat = (headers: Record<string, string>) =>
    fetch(new URL("/api/commands", server.url), {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({
        commandId: crypto.randomUUID(),
        command: { type: "chat.send", botId: "infra", text: "Hello through Access" },
      }),
    });
  for (const foreign of ["https://other.example.test", `http://${publicHost}`, "null"]) {
    expect((await chat({ ...publicHeaders, origin: foreign, "x-forwarded-host": new URL(origin).host })).status).toBe(
      403,
    );
  }
  expect((await chat({ host: publicHost, [ACCESS_ASSERTION]: publicHeaders[ACCESS_ASSERTION] })).status).toBe(403);
  const turn = Promise.withResolvers<void>();
  const unsubscribe = chitti.log.subscribe((event) => {
    if (event.type === "turn.ended" && event.botId === "infra") turn.resolve();
  });
  try {
    expect(await (await chat(publicHeaders)).json()).toMatchObject({ ok: true });
    await turn.promise;
  } finally {
    unsubscribe();
  }
  const form = await fetch(new URL("/api/sign-in/secret", server.url), {
    method: "POST",
    headers: { ...publicHeaders, "x-chitti": "1", "x-forwarded-host": "ignored.example.test" },
    body: "{}",
  });
  expect(form.status).toBe(400);
  expect(await form.json()).toEqual({ ok: false, error: "Check the sign-in fields." });
});

test("Access blocks MCP, internal health, Kriyan setup and CDP while local bot MCP still works", async () => {
  const { chitti, server, publicHeaders } = await boot();
  const { token } = chitti.gateway.endpoint("infra");
  const mcp = (headers: Record<string, string> = {}) =>
    fetch(new URL("/mcp", server.url), {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
  expect((await mcp(publicHeaders)).status).toBe(403);
  expect((await mcp({ host: publicHost })).status).toBe(403);
  expect((await mcp({ [ACCESS_ASSERTION]: publicHeaders[ACCESS_ASSERTION] })).status).toBe(403);
  const local = await mcp();
  expect(local.status).toBe(200);
  expect(((await local.json()) as { result: { tools: unknown[] } }).result.tools.length).toBeGreaterThan(0);
  for (const path of [
    "/mcp/t3",
    "/api/health",
    "/api/kriyan/connect",
    "/api/kriyan/callback",
    "/api/browsers/infra/cdp/json/version",
  ]) {
    expect((await fetch(new URL(path, server.url), { headers: publicHeaders })).status).toBe(403);
  }
});

function upgrade(port: number, path: string, headers: Record<string, string>) {
  return new Promise<string>((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    socket.on("error", reject);
    socket.setTimeout(2000, () => socket.destroy(new Error("WebSocket upgrade timed out")));
    socket.on("connect", () => {
      socket.write(
        [
          `GET ${path} HTTP/1.1`,
          "Connection: Upgrade",
          "Upgrade: websocket",
          "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
          "Sec-WebSocket-Version: 13",
          ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
          "",
          "",
        ].join("\r\n"),
      );
    });
    let head = "";
    socket.on("data", (chunk) => {
      head += chunk.toString();
      const end = head.indexOf("\r\n");
      if (end < 0) return;
      socket.destroy();
      resolve(head.slice(0, end));
    });
  });
}

test("public chat and screen WebSockets require a verified Access assertion and the HTTPS origin", async () => {
  const { server, publicHeaders } = await boot();
  const port = Number(server.url.port);
  for (const path of ["/ws", "/browser/infra", "/vnc"]) {
    expect(await upgrade(port, path, { host: publicHost, origin })).toBe("HTTP/1.1 403 Forbidden");
    expect(await upgrade(port, path, { ...publicHeaders, origin: "https://other.example.test" })).toBe(
      "HTTP/1.1 403 Forbidden",
    );
  }
  for (const path of ["/ws", "/browser/infra"]) {
    expect(await upgrade(port, path, publicHeaders)).toBe("HTTP/1.1 101 Switching Protocols");
  }
});

function connectSocket(port: number, path: string, headers: Record<string, string>) {
  const BunWebSocket = WebSocket as typeof WebSocket & (new (url: string, options: Bun.WebSocketOptions) => WebSocket);
  const socket = new BunWebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
  running.push(() => socket.close());
  return {
    socket,
    opened: new Promise<void>((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = () => reject(new Error(`WebSocket failed to open: ${path}`));
    }),
    closed: new Promise<number>((resolve) => {
      socket.onclose = (event) => resolve(event.code);
    }),
  };
}

test("Usage records timing reports from an authenticated WebSocket under the Access route", async () => {
  const { server, publicHeaders } = await boot();
  const { socket, opened } = connectSocket(Number(server.url.port), "/ws", publicHeaders);
  await opened;
  const commandId = crypto.randomUUID();
  const processed = new Promise<void>((resolve) => {
    socket.onmessage = (event) => {
      const message = JSON.parse(String(event.data));
      if (message.type === "receipt" && message.receipt.commandId === commandId) resolve();
    };
  });
  socket.send(JSON.stringify({ type: "hello", after: 0, timings: true }));
  socket.send(
    JSON.stringify({ type: "timings", id: crypto.randomUUID(), client: "web", samples: [{ span: "open", ms: 42 }] }),
  );
  socket.send(JSON.stringify({ type: "command", commandId, command: { type: "turn.stop", botId: "infra" } }));
  await processed;
  const usage = await fetch(new URL("/api/usage", server.url), { headers: publicHeaders });
  expect(usage.status).toBe(200);
  expect((await usage.json()).timings).toEqual(
    [1, 7].map((days) => ({ days, client: "web", route: "access", span: "open", count: 1, median: 42, p90: 42 })),
  );
});

test("Access closes an open chat and browser WebSocket at token expiry with code 4401", async () => {
  const { server, accessHeaders } = await boot();
  const expiresAt = Date.now() + 1_200;
  const headers = await accessHeaders(expiresAt / 1000);
  const port = Number(server.url.port);
  const sockets = [connectSocket(port, "/ws", headers), connectSocket(port, "/browser/infra", headers)];
  await Promise.all(sockets.map(({ opened }) => opened));
  expect(await Promise.all(sockets.map(({ closed }) => closed))).toEqual([4401, 4401]);
  expect(Date.now()).toBeGreaterThanOrEqual(expiresAt);
});

test("Access limits WebSocket authorization to one hour even when the token is valid for longer", async () => {
  const { server, accessHeaders } = await boot();
  const now = Date.now();
  setSystemTime(new Date(now));
  const headers = await accessHeaders(Math.floor(now / 1000) + 7200);
  const { socket, opened, closed } = connectSocket(Number(server.url.port), "/ws", headers);
  await opened;
  setSystemTime(new Date(now + 60 * 60 * 1000 + 1));
  socket.send(JSON.stringify({ type: "hello", after: 0 }));
  expect(await closed).toBe(4401);
});

test("Access clock tolerance does not let an expired assertion open a WebSocket", async () => {
  const { server, accessHeaders } = await boot();
  const headers = await accessHeaders(Math.floor(Date.now() / 1000) - 10);
  const me = await fetch(new URL("/api/me", server.url), { headers });
  expect(me.status).toBe(200);
  expect(await upgrade(Number(server.url.port), "/ws", headers)).toBe("HTTP/1.1 403 Forbidden");
});
