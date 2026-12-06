import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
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

function keysServer(key: SigningKey) {
  const requests: string[] = [];
  let keys = [key.jwk];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      if (new URL(req.url).pathname !== "/cdn-cgi/access/certs") return new Response(null, { status: 404 });
      return Response.json({ keys });
    },
  });
  running.push(() => server.stop(true));
  const whoIs = cloudflareAccessWhoIs(config, (url, init) => {
    requests.push(String(url));
    return fetch(new URL(new URL(url).pathname, server.url), init);
  });
  return {
    whoIs,
    requests,
    rotate(next: SigningKey) {
      keys = [next.jwk, key.jwk];
    },
  };
}

const request = (token?: string) =>
  new Request(origin, { headers: token ? { [ACCESS_ASSERTION]: token } : { cookie: "CF_Authorization=ignored" } });

test("Access returns the allow-listed email and uses cached keys for subsequent requests", async () => {
  const key = await first;
  const { whoIs, requests } = keysServer(key);
  const req = request(await sign(key));
  expect((await whoIs(req, peer))?.user).toBe(email);
  expect((await whoIs(req, peer))?.user).toBe(email);
  expect(requests).toEqual([`${config.issuer}/cdn-cgi/access/certs`]);
});

test("Access requires an assertion header and a loopback TCP peer", async () => {
  const key = await first;
  const { whoIs, requests } = keysServer(key);
  const req = request(await sign(key));
  expect(await whoIs(request(), peer)).toBeNull();
  expect(await whoIs(req, { address: "192.0.2.11", port: peer.port })).toBeNull();
  expect(await whoIs(req, null)).toBeNull();
  expect(requests).toEqual([]);
});

test("Access rejects bad signatures and algorithms other than RS256", async () => {
  const key = await first;
  const { whoIs } = keysServer(key);
  const forged = await sign(await second, {}, key.jwk.kid);
  const hs = await new SignJWT(claims())
    .setProtectedHeader({ alg: "HS256", kid: key.jwk.kid })
    .sign(crypto.getRandomValues(new Uint8Array(32)));
  expect(await whoIs(request(forged), peer)).toBeNull();
  expect(await whoIs(request(hs), peer)).toBeNull();
});

const rejectedClaims: [string, () => Partial<JWTPayload>][] = [
  ["a wrong audience", () => ({ aud: ["other-app"] })],
  ["a wrong issuer", () => ({ iss: "https://other-team.cloudflareaccess.com" })],
  ["an expired assertion", () => ({ exp: Math.floor(Date.now() / 1000) - 1 })],
  ["no expiry", () => ({ exp: undefined })],
  ["a future not-before time", () => ({ nbf: Math.floor(Date.now() / 1000) + 60 })],
  ["an email outside the allow list", () => ({ email: "other@example.test" })],
];
for (const [reason, overrides] of rejectedClaims) {
  test(`Access rejects ${reason}`, async () => {
    const key = await first;
    const { whoIs } = keysServer(key);
    expect(await whoIs(request(await sign(key, overrides())), peer)).toBeNull();
  });
}

test("Access accepts an assertion without an optional not-before claim", async () => {
  const key = await first;
  const { whoIs } = keysServer(key);
  expect((await whoIs(request(await sign(key, { nbf: undefined })), peer))?.user).toBe(email);
});

test("an unknown key ID refreshes the JWKS and accepts a rotated key", async () => {
  const key = await first;
  const rotated = await second;
  const { whoIs, requests, rotate } = keysServer(key);
  expect((await whoIs(request(await sign(key)), peer))?.user).toBe(email);
  rotate(rotated);
  await Bun.sleep(1_050);
  const req = request(await sign(rotated));
  expect((await whoIs(req, peer))?.user).toBe(email);
  expect((await whoIs(req, peer))?.user).toBe(email);
  expect(requests).toEqual([`${config.issuer}/cdn-cgi/access/certs`, `${config.issuer}/cdn-cgi/access/certs`]);
});

async function boot() {
  const key = await first;
  const { whoIs } = keysServer(key);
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
