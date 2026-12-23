import { Database } from "bun:sqlite";
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { createHash, generateKeyPairSync, randomBytes, sign as signChallenge } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  FileLink,
  NATIVE_DEVICE_HEADER,
  NativeDevicePairing,
  NativeDevicePairingStatus,
  WebDevices,
} from "@chitti/core/protocol";
import { customFetch, exportJWK, generateKeyPair, type JWK, type JWTPayload, SignJWT } from "jose";
import { type AppOptions, createChitti } from "../app.ts";
import type { Accounts } from "../connections/accounts.ts";
import { openDeviceStore } from "../devices/deviceStore.ts";
import { testPasskey } from "../devices/webauthn.fixture.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { kriyanAuth, kriyanMcp } from "../planner/kriyan.ts";
import { startHttp } from "./server.ts";
import { ACCESS_ASSERTION, cloudflareAccessWhoIs, tailscaleWhoIs, trustLocal, type WhoIs } from "./whoIs.ts";

const publicHost = "chitti.example.test";
const origin = `https://${publicHost}`;
const email = "chitti-user@example.test";
const otherEmail = "other-chitti-user@example.test";
const config = {
  issuer: "https://chitti-test.cloudflareaccess.com",
  audience: "chitti-test-audience",
  emails: new Set([email, otherEmail]),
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

const trustTailnet: WhoIs = async () => ({ route: "tailscale", user: email });

async function boot({
  useAccess = true,
  privateWhoIs = trustLocal,
  integrations,
  hostName,
}: {
  useAccess?: boolean;
  privateWhoIs?: WhoIs;
  integrations?: Pick<AppOptions, "accounts" | "kriyan">;
  hostName?: string;
} = {}) {
  const key = await first;
  const { whoIs } = keysServer(key.jwk);
  const home = mkdtempSync(join(tmpdir(), "chitti-access-"));
  const harnesses = { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) };
  const chitti = createChitti({ home, toolsBaseUrl: "http://127.0.0.1:1", harnesses, ...integrations });
  const path = join(home, "device-auth.sqlite");
  const devices = openDeviceStore(path, publicHost);
  const server = startHttp({
    port: 0,
    host: "127.0.0.1",
    hostName,
    webDist: join(home, "web"),
    version: "test",
    chitti,
    whoIs: privateWhoIs,
    publicIngress: { devices, access: useAccess ? whoIs : null },
  });
  running.push(async () => {
    await server.stop(true);
    devices.close();
    await chitti.close();
    rmSync(home, { recursive: true, force: true });
  });
  expect(chitti.dispatch(crypto.randomUUID(), { type: "bot.create", id: "infra", job: "", apps: [] }).ok).toBe(true);
  const headers: Record<string, string> = useAccess
    ? { host: publicHost, [ACCESS_ASSERTION]: await sign(key), origin }
    : { "x-chitti-public-origin": origin, origin };
  const request = (path: string, init?: RequestInit) => fetch(new URL(path, server.url), init);
  const settings = () => request("/api/devices");
  const write = (path: string, data: object = {}, headers: Record<string, string> = {}, method = "POST") =>
    request(path, {
      method,
      headers: { "x-chitti": "1", "content-type": "application/json", ...headers },
      body: JSON.stringify(data),
    });
  const issue = async (purpose?: "android") => {
    const response = await write("/api/devices", { purpose });
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    return (await response.json()) as { code: string; expiresAt: number; url: string };
  };
  const registration = (code: string, name = "My phone") =>
    write("/api/device-auth/enroll/options", { code, name }, headers);
  const beginSignIn = () => write("/api/device-auth/sign-in/options", {}, headers);
  const enroll = async () => {
    const { code } = await issue();
    const options = await registration(code);
    const passkey = testPasskey(origin);
    const {
      flow,
      options: { challenge },
    } = await readOptions(options);
    const completed = await write(
      "/api/device-auth/enroll/verify",
      { flow, credential: passkey.register(challenge) },
      headers,
    );
    return { passkey, code, cookie: await readCookie(completed) };
  };
  return {
    chitti,
    home,
    server,
    path,
    headers,
    request,
    settings,
    write,
    issue,
    registration,
    beginSignIn,
    enroll,
    accessHeaders: async (exp: number, signedEmail = email) => ({
      host: publicHost,
      [ACCESS_ASSERTION]: await sign(key, { exp, email: signedEmail }),
      origin,
    }),
    publicHeaders: async (): Promise<Record<string, string>> => ({ ...headers, cookie: (await enroll()).cookie }),
  };
}

async function readOptions(response: Response) {
  expect(response.status).toBe(200);
  return (await response.json()) as { flow: string; options: { challenge: string } };
}

async function readCookie(response: Response) {
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  const header = response.headers.get("set-cookie") ?? "";
  expect(
    /^__Host-chitti_device=[A-Za-z0-9_-]{43}; Max-Age=2592000; Path=\/; HttpOnly; Secure; SameSite=Strict$/.test(
      header,
    ),
  ).toBe(true);
  return header.split(";")[0]!;
}

test("the public host authenticates the chat API, checks the HTTPS origin and prevents shared caching", async () => {
  const { chitti, server, publicHeaders: signIn } = await boot();
  const publicHeaders = await signIn();
  const me = await fetch(new URL("/api/me", server.url), { headers: publicHeaders });
  expect(me.status).toBe(200);
  expect(await me.json()).toEqual({ user: email });
  expect(me.headers.get("cache-control")).toBe("no-store");
  const recovery = await fetch(new URL("/api/me?recovery=1", server.url), { headers: publicHeaders });
  expect(await recovery.json()).toEqual({
    user: email,
    deviceId: expect.any(String),
    ledgerId: chitti.log.noticeLedgerId,
  });
  const id = crypto.randomUUID();
  chitti.log.commit(id, () => []);
  const receipt = await fetch(new URL(`/api/commands/${id}/receipt`, server.url), { headers: publicHeaders });
  expect(await receipt.json()).toEqual({ commandId: id, ok: true });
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
  expect((await chat({ host: publicHost, [ACCESS_ASSERTION]: publicHeaders[ACCESS_ASSERTION]! })).status).toBe(403);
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
  const form = await fetch(new URL("/api/sign-ins/sign-out", server.url), {
    method: "POST",
    headers: {
      ...publicHeaders,
      "x-chitti": "1",
      "content-type": "application/json",
      "x-forwarded-host": "ignored.example.test",
    },
    body: "{}",
  });
  expect(form.status).toBe(400);
  expect(await form.json()).toEqual({ ok: false, error: "Pick a bot and a site." });
});

test("Access blocks MCP, internal health, Kriyan setup and CDP while local bot MCP still works", async () => {
  const { chitti, server, publicHeaders: signIn } = await boot();
  const publicHeaders = await signIn();
  const { token } = chitti.gateway.endpoint("infra");
  const mcp = (headers: Record<string, string> = {}) =>
    fetch(new URL("/mcp", server.url), {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
  expect((await mcp(publicHeaders)).status).toBe(403);
  expect((await mcp({ host: publicHost })).status).toBe(403);
  expect((await mcp({ [ACCESS_ASSERTION]: publicHeaders[ACCESS_ASSERTION]! })).status).toBe(403);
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

for (const useAccess of [false, true])
  test(`a deploy on this Mac can ask for a safe point with ${useAccess ? "Access" : "public device sign-in"} on, and nobody else can`, async () => {
    let enrolling = true;
    const privateWhoIs: WhoIs = async (req, from) => (enrolling ? trustLocal(req, from) : null);
    const { chitti, home, request, publicHeaders: signIn } = await boot({ useAccess, privateWhoIs });
    const authorization = `Bearer ${readFileSync(join(home, "t3-mcp-token"), "utf8").trim()}`;
    const ask = async (headers: Record<string, string>) =>
      (await request("/api/restart", { method: "POST", headers })).status;
    const device = await signIn();
    enrolling = false;
    expect(await ask({ authorization, ...device })).toBe(403);
    expect(await ask({ authorization, host: publicHost })).toBe(403);
    expect(await ask({ authorization, "x-chitti-public-origin": origin })).toBe(403);
    expect(await ask({ authorization, "x-forwarded-proto": "https" })).toBe(403);
    expect(await ask({ authorization, host: "chitti.other.example.test" })).toBe(403);
    expect(await ask({})).toBe(401);
    expect(await ask({ authorization: "Bearer wrong" })).toBe(401);
    expect(await ask({ authorization: `Bearer ${chitti.gateway.endpoint("infra").token}` })).toBe(401);
    expect((await request("/api/restart", { headers: { authorization } })).status).not.toBe(200);
    const answer = await request("/api/restart", { method: "POST", headers: { authorization } });
    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({ ready: true, waitingFor: [] });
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

test("an Access assertion alone cannot read the API or upgrade the chat socket", async () => {
  const { server, headers: publicHeaders } = await boot();
  const me = await fetch(new URL("/api/me", server.url), { headers: publicHeaders });
  expect(me.status).toBe(401);
  const receipt = await fetch(new URL(`/api/commands/${crypto.randomUUID()}/receipt`, server.url), {
    headers: publicHeaders,
  });
  expect(receipt.status).toBe(401);
  expect(await upgrade(Number(server.url.port), "/ws", publicHeaders)).toBe("HTTP/1.1 401 Unauthorized");
});

test("public chat and screen WebSockets require a verified Access assertion and the HTTPS origin", async () => {
  const { server, publicHeaders: signIn } = await boot();
  const publicHeaders = await signIn();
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
  const { server, publicHeaders: signIn } = await boot();
  const publicHeaders = await signIn();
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
  const { server, accessHeaders, enroll } = await boot();
  const { cookie } = await enroll();
  const expiresAt = Date.now() + 1_200;
  const headers = { ...(await accessHeaders(expiresAt / 1000)), cookie };
  const port = Number(server.url.port);
  const sockets = [connectSocket(port, "/ws", headers), connectSocket(port, "/browser/infra", headers)];
  await Promise.all(sockets.map(({ opened }) => opened));
  expect(await Promise.all(sockets.map(({ closed }) => closed))).toEqual([4401, 4401]);
  expect(Date.now()).toBeGreaterThanOrEqual(expiresAt);
});

test("Access limits WebSocket authorization to one hour even when the token is valid for longer", async () => {
  const { server, accessHeaders, enroll } = await boot();
  const { cookie } = await enroll();
  const now = Date.now();
  setSystemTime(new Date(now));
  const headers = { ...(await accessHeaders(Math.floor(now / 1000) + 7200)), cookie };
  const { socket, opened, closed } = connectSocket(Number(server.url.port), "/ws", headers);
  await opened;
  setSystemTime(new Date(now + 60 * 60 * 1000 + 1));
  socket.send(JSON.stringify({ type: "hello", after: 0 }));
  expect(await closed).toBe(4401);
});

test("Access clock tolerance does not let an expired assertion open a WebSocket", async () => {
  const { server, accessHeaders, enroll } = await boot();
  const { cookie } = await enroll();
  const headers = { ...(await accessHeaders(Math.floor(Date.now() / 1000) - 10)), cookie };
  const me = await fetch(new URL("/api/me", server.url), { headers });
  expect(me.status).toBe(200);
  expect(await upgrade(Number(server.url.port), "/ws", headers)).toBe("HTTP/1.1 403 Forbidden");
});

test("only trusted sessions can issue an enrollment code", async () => {
  const untrusted = await boot({ useAccess: false, privateWhoIs: tailscaleWhoIs(0) });
  const { token } = untrusted.chitti.gateway.endpoint("infra");
  expect((await untrusted.write("/api/devices", {}, { origin, authorization: `Bearer ${token}` })).status).toBe(401);
  expect((await untrusted.write("/api/devices", {}, { origin, "tailscale-user-login": email })).status).toBe(401);
  const access = await boot();
  expect((await access.write("/api/devices", {}, access.headers)).status).toBe(401);
  expect((await access.write("/api/devices", {}, await access.publicHeaders())).status).toBe(403);
  const trusted = await boot({ privateWhoIs: trustTailnet });
  const start = Date.now();
  const code = await trusted.issue();
  expect(code.expiresAt).toBeGreaterThanOrEqual(start + 600_000);
  expect(code.url.startsWith(`${origin}/device-sign-in#code=`)).toBe(true);
});

test("a code expires at ten minutes even when a browser already started enrollment", async () => {
  const start = Date.now();
  setSystemTime(new Date(start));
  const { issue, registration, write, headers } = await boot({ useAccess: false });
  const { code, expiresAt } = await issue();
  expect(expiresAt).toBe(start + 600_000);
  setSystemTime(new Date(expiresAt - 1));
  const { flow, options } = await readOptions(await registration(code));
  setSystemTime(new Date(expiresAt));
  const credential = testPasskey(origin).register(options.challenge);
  expect((await write("/api/device-auth/enroll/verify", { flow, credential }, headers)).status).toBe(401);
  expect((await registration(code)).status).toBe(401);
});

test("only one enrollment can redeem a code, including concurrent verifications", async () => {
  const now = Date.now();
  setSystemTime(new Date(now));
  const { issue, registration, write, headers, settings } = await boot({ useAccess: false });
  const { code } = await issue();
  const starts = await Promise.all(
    ["My phone", "Second phone"].map(async (name) => readOptions(await registration(code, name))),
  );
  const results = await Promise.all(
    starts.map(({ flow, options }) =>
      write(
        "/api/device-auth/enroll/verify",
        { flow, credential: testPasskey(origin).register(options.challenge) },
        headers,
      ),
    ),
  );
  expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
  expect((await registration(code)).status).toBe(401);
  const { devices, canEnroll } = await (await settings()).json();
  const name = results[0]!.ok ? "My phone" : "Second phone";
  expect(canEnroll).toBe(true);
  expect(devices).toEqual([
    {
      id: devices[0].id,
      name,
      route: "public",
      addedAt: now,
      lastUsedAt: now,
      lastRoute: "cloudflare",
      lastRouteAt: now,
      current: false,
    },
  ]);
});

test("a returning device needs a fresh verified assertion and cannot regress its counter", async () => {
  const { enroll, beginSignIn, write, headers, request } = await boot({ useAccess: false });
  const { passkey } = await enroll();
  const verify = (flow: string, credential: ReturnType<typeof passkey.assert>) =>
    write("/api/device-auth/sign-in/verify", { flow, credential }, headers);
  const first = await readOptions(await beginSignIn());
  const good = passkey.assert(first.options.challenge, 3);
  const cookie = await readCookie(await verify(first.flow, good));
  expect((await request("/api/me", { headers: { ...headers, cookie } })).status).toBe(200);
  expect((await verify(first.flow, good)).status).toBe(401);
  const second = await readOptions(await beginSignIn());
  const rejected = await verify(second.flow, passkey.assert(second.options.challenge, 2));
  expect(rejected.status).toBe(401);
  expect(rejected.headers.get("set-cookie")).toBeNull();
  const unverified = await readOptions(await beginSignIn());
  expect((await verify(unverified.flow, passkey.assert(unverified.options.challenge, 4, false))).status).toBe(401);
});

test("the public Worker path requires a device for API, shell, chat and screen and blocks private routes", async () => {
  const { server, request, headers, write } = await boot({ useAccess: false, privateWhoIs: async () => null });
  const unauthorized = await request("/api/state", { headers });
  expect(unauthorized.status).toBe(401);
  expect(unauthorized.headers.get("cache-control")).toBe("no-store");
  expect((await request("/api/me")).status).toBe(401);
  expect((await request("/", { headers })).status).toBe(401);
  const page = await request("/b/infra", { headers: { ...headers, "sec-fetch-mode": "navigate" }, redirect: "manual" });
  expect(page.status).toBe(303);
  expect(page.headers.get("location")).toBe("/device-sign-in?next=%2Fb%2Finfra");
  for (const path of ["/ws", "/browser/infra", "/vnc"])
    expect(await upgrade(Number(server.url.port), path, { ...headers, host: publicHost })).toBe(
      "HTTP/1.1 401 Unauthorized",
    );
  for (const path of ["/mcp", "/mcp/t3", "/api/health", "/api/kriyan/callback", "/api/browsers/infra/cdp/json/version"])
    expect((await request(path, { headers })).status).toBe(403);
  expect((await request("/api/health")).status).toBe(200);
  expect(
    (await write("/api/device-auth/sign-in/options", {}, { ...headers, origin: "https://wrong.example.test" })).status,
  ).toBe(403);
});

test("a mismatched Worker origin header is ignored on a trusted request", async () => {
  const { request, headers } = await boot({ useAccess: false, privateWhoIs: trustTailnet });
  const me = await request("/api/me", { headers: { "x-chitti-public-origin": "https://wrong.example.test" } });
  expect(me.status).toBe(200);
  expect(await me.json()).toEqual({ user: email });
  expect((await request("/api/me", { headers })).status).toBe(401);
});

test("a removed Access device loses HTTP and all open sockets, with its removal in the audit log", async () => {
  const { server, headers, enroll, settings, write, request, path } = await boot();
  const { cookie, passkey } = await enroll();
  const authenticated = { ...headers, cookie };
  const { flow, options } = await readOptions(await write("/api/device-auth/sign-in/options", {}, headers));
  const freshCookie = await readCookie(
    await write("/api/device-auth/sign-in/verify", { flow, credential: passkey.assert(options.challenge, 1) }, headers),
  );
  const sockets = [
    connectSocket(Number(server.url.port), "/ws", authenticated),
    connectSocket(Number(server.url.port), "/browser/infra", { ...headers, cookie: freshCookie }),
  ];
  await Promise.all(sockets.map(({ opened }) => opened));
  const {
    devices: [device],
  } = await (await settings()).json();
  expect((await request("/api/me", { headers: { host: publicHost, origin, cookie } })).status).toBe(403);
  expect((await write(`/api/devices/${device.id}`, {}, {}, "DELETE")).status).toBe(204);
  expect(await Promise.all(sockets.map(({ closed }) => closed))).toEqual([4403, 4403]);
  for (const cookie of [authenticated.cookie, freshCookie]) {
    expect((await request("/api/me", { headers: { ...headers, cookie } })).status).toBe(401);
    expect(await upgrade(Number(server.url.port), "/ws", { ...headers, cookie })).toBe("HTTP/1.1 401 Unauthorized");
  }
  const reopened = await request("/b/infra", {
    headers: { ...headers, cookie, "sec-fetch-mode": "navigate" },
    redirect: "manual",
  });
  expect(reopened.status).toBe(303);
  expect(reopened.headers.get("location")).toBe("/device-sign-in?next=%2Fb%2Finfra&removed=1");
  expect(await (await settings()).json()).toEqual({ canEnroll: true, devices: [] });
  using audit = new Database(path, { readonly: true });
  expect(audit.query("SELECT type, deviceId FROM device_events ORDER BY seq").all()).toEqual(
    ["device.enrolled", "device.signed-in", "device.signed-in", "device.removed"].map((type) => ({
      type,
      deviceId: device.id,
    })),
  );
});

test("a device session slides on use and expires after 30 idle days", async () => {
  const { headers, enroll, request } = await boot({ useAccess: false });
  const now = Date.now();
  const days = (n: number) => 86_400_000 * n;
  setSystemTime(new Date(now));
  const { cookie } = await enroll();
  const me = () => request("/api/me", { headers: { ...headers, cookie } });
  setSystemTime(new Date(now + days(29)));
  expect((await me()).status).toBe(200);
  setSystemTime(new Date(now + days(59)));
  expect((await me()).status).toBe(401);
});

test("invalid enrollment attempts are limited by the Worker IP", async () => {
  const { headers, write } = await boot({ useAccess: false });
  const attempt = (ip: string) =>
    write(
      "/api/device-auth/enroll/options",
      { code: "WRONG", name: "My phone" },
      {
        ...headers,
        "x-chitti-client-ip": ip,
        "cf-connecting-ip": "203.0.113.99",
      },
    );
  const start = Date.now();
  setSystemTime(new Date(start));
  for (let ip = 1; ip <= 15; ip++) {
    for (let count = 0; count < 20; count++) expect((await attempt(`192.0.2.${ip}`)).status).toBe(401);
    const limited = await attempt(`192.0.2.${ip}`);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("60");
  }
  expect((await attempt("192.0.2.16")).status).toBe(401);
  setSystemTime(new Date(start + 60_000));
  expect((await attempt("192.0.2.15")).status).toBe(401);
});

async function nativeFixture() {
  const app = await boot({ useAccess: false, privateWhoIs: trustTailnet, hostName: "Pairing test Mac" });
  const headers = { "x-chitti-public-origin": origin, "content-type": "application/json" };
  const post = (path: string, body: unknown, extraHeaders = {}) =>
    app.request(`/api/devices/native/${path}`, {
      method: "POST",
      headers: { ...headers, ...extraHeaders },
      body: JSON.stringify(body),
    });
  const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicKey = key.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const prove = (challenge: string) =>
    signChallenge("sha256", Buffer.from(challenge, "base64"), key.privateKey).toString("base64");
  const redeem = async (code: string, key = publicKey) => {
    const response = await post("enrol", { code, name: "My Pixel", publicKey: key });
    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toBeNull();
    const body = await response.json();
    expect(body).not.toHaveProperty("match");
    return NativeDevicePairing.parse(body);
  };
  const decide = async (requestId: string, type: "device.approve" | "device.deny", headers?: Record<string, string>) =>
    app.write("/api/commands", { commandId: crypto.randomUUID(), command: { type, requestId } }, headers);
  const enroll = async (code: string) => {
    const request = await redeem(code);
    expect(await (await decide(request.requestId, "device.approve")).json()).toMatchObject({ ok: true });
    return request;
  };
  const status = async (requestId: string) => {
    const response = await app.request(`/api/devices/native/pending/${requestId}`, { headers });
    expect(response.headers.get("cache-control")).toBe("no-store");
    return NativeDevicePairingStatus.parse(await response.json()).status;
  };
  const challenge = async (deviceId: string) => {
    const response = await post("challenge", { deviceId });
    expect(response.status).toBe(200);
    return (await response.json()) as { challenge: string; expiresAt: number };
  };
  return { ...app, headers, post, publicKey, prove, redeem, decide, enroll, challenge, status };
}

async function nativeError(response: Response, error: string) {
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ error });
}

test("a public Android session can link a page and its assets for 15 minutes", async () => {
  const app = await nativeFixture();
  const { deviceId } = await app.enroll((await app.issue("android")).code);
  const { challenge } = await app.challenge(deviceId);
  const signedIn = await app.post("session", { deviceId, challenge, signature: app.prove(challenge) });
  expect(signedIn.status).toBe(200);
  const { token } = (await signedIn.json()) as { token: string };
  const publicHeaders = { "x-chitti-public-origin": origin };
  const nativeHeaders = { ...publicHeaders, [NATIVE_DEVICE_HEADER]: token };
  const folder = join(dirname(app.path), "bots", "infra");
  const html = '<link rel="stylesheet" href="style.css"><h1>Report</h1>';
  await Bun.write(join(folder, "reports", "December report.html"), html);
  await Bun.write(join(folder, "reports", "style.css"), "h1 { color: teal }");
  await Bun.write(join(folder, "reports", "media", "caption.txt"), "December figures");
  await Bun.write(join(folder, "reports", "locked", "index.html"), "Reserved");
  await Bun.write(join(folder, "reports", "locked", "OPENS"), "2999-01-01\n");
  await Bun.write(join(folder, "reports", ".hidden.txt"), "Hidden");
  await Bun.write(join(folder, "outside.txt"), "Outside of reports");
  symlinkSync(join(folder, "outside.txt"), join(folder, "reports", "outside.txt"));
  const base = "/api/bots/infra";
  const input = { path: "reports/December report.html", view: "file" };
  const page = `${base}/page/reports/December%20report.html`;
  expect((await app.request(page, { headers: publicHeaders })).status).toBe(401);
  expect((await app.write(`${base}/file-link`, input, { ...publicHeaders, origin })).status).toBe(401);
  expect(
    (await app.write(`${base}/file-link`, input, { ...nativeHeaders, origin: "https://elsewhere.example" })).status,
  ).toBe(403);
  expect(
    (
      await app.request(`${base}/file-link`, {
        method: "POST",
        headers: { ...nativeHeaders, "content-type": "application/json" },
        body: JSON.stringify(input),
      })
    ).status,
  ).toBe(403);

  const mintedAt = Date.now();
  setSystemTime(new Date(mintedAt));
  const minted = await app.write(`${base}/file-link`, input, nativeHeaders);
  expect(minted.status).toBe(200);
  expect(minted.headers.get("cache-control")).toBe("no-store");
  const { url } = FileLink.parse(await minted.json());
  expect(url).toMatch(/^\/api\/file-links\/[A-Za-z0-9_-]{43}\/December%20report\.html$/);
  const opened = await app.request(url, { headers: publicHeaders });
  expect(opened.status).toBe(200);
  expect(opened.headers.get("content-security-policy")).toStartWith("sandbox ");
  expect(opened.headers.get("referrer-policy")).toBe("no-referrer");
  expect(await opened.text()).toBe(html);
  const download = await app.request(`${url}?download=1`, { headers: publicHeaders });
  expect(download.headers.get("content-disposition")).toBe(
    `attachment; filename="December report.html"; filename*=UTF-8''December%20report.html`,
  );
  const fromPage = (asset: string) =>
    app.request(new URL(asset, new URL(url, app.server.url)).pathname, {
      headers: { ...publicHeaders, "sec-fetch-site": "cross-site" },
    });
  const css = await fromPage("style.css");
  expect(css.status).toBe(200);
  expect(css.headers.get("content-type")).toBe("text/css; charset=utf-8");
  expect(await css.text()).toBe("h1 { color: teal }");
  expect(await (await fromPage("media/caption.txt")).text()).toBe("December figures");
  expect((await fromPage("locked/index.html")).status).toBe(403);
  expect((await fromPage("..%2Foutside.txt")).status).toBe(404);
  expect((await fromPage("outside.txt")).status).toBe(404);
  expect((await fromPage(".hidden.txt")).status).toBe(404);
  expect((await app.request(`/api/file-links/${"A".repeat(43)}/style.css`, { headers: publicHeaders })).status).toBe(
    404,
  );
  setSystemTime(new Date(mintedAt + 15 * 60_000));
  expect((await app.request(url, { headers: publicHeaders })).status).toBe(404);
  expect((await fromPage("style.css")).status).toBe(404);
});

test("a public Android session opens a live page with a link that lasts 15 minutes", async () => {
  const app = await nativeFixture();
  const { deviceId } = await app.enroll((await app.issue("android")).code);
  const { challenge } = await app.challenge(deviceId);
  const signedIn = await app.post("session", { deviceId, challenge, signature: app.prove(challenge) });
  const { token } = (await signedIn.json()) as { token: string };
  const publicHeaders = { "x-chitti-public-origin": origin };
  const nativeHeaders = { ...publicHeaders, [NATIVE_DEVICE_HEADER]: token };
  const now = Date.now();
  app.chitti.log.append({
    type: "page.saved",
    page: { id: "jobs", botId: "infra", title: "Jobs", file: "pages/jobs.html", version: 1, updatedAt: now },
  });
  await Bun.write(join(dirname(app.path), "pages", "jobs", "1.html"), "<p>Bosch</p>");
  expect((await app.request("/api/pages/jobs", { headers: publicHeaders })).status).toBe(401);
  expect((await app.write("/api/pages/jobs/link", {}, { ...publicHeaders, origin })).status).toBe(401);
  expect((await app.write("/api/pages/other/link", {}, nativeHeaders)).status).toBe(404);

  setSystemTime(new Date(now));
  const { url } = FileLink.parse(await (await app.write("/api/pages/jobs/link", {}, nativeHeaders)).json());
  expect(url).toMatch(/^\/api\/page-links\/[A-Za-z0-9_-]{43}$/);
  const opened = await app.request(`${url}?theme=dark`, { headers: publicHeaders });
  expect(opened.status).toBe(200);
  expect(opened.headers.get("content-security-policy")).toStartWith("sandbox ");
  const html = await opened.text();
  expect(html).toContain('data-theme="dark"');
  expect(html).toContain("<p>Bosch</p>");
  expect((await app.request(`/api/page-links/${"A".repeat(43)}`, { headers: publicHeaders })).status).toBe(404);
  expect((await app.request(url, { method: "POST", headers: publicHeaders })).status).toBe(403);
  setSystemTime(new Date(now + 15 * 60_000));
  expect((await app.request(url, { headers: publicHeaders })).status).toBe(404);
});

test("anyone with the link can read a shared page and nothing else, until it is turned off", async () => {
  const app = await nativeFixture();
  const headers = { "x-chitti-public-origin": origin };
  const token = "s".repeat(43);
  app.chitti.log.append(
    {
      type: "page.saved",
      page: { id: "jobs", botId: "infra", title: "Jobs", file: "pages/jobs.html", version: 1, updatedAt: 1 },
    },
    { type: "page.shared", pageId: "jobs", share: { url: `${origin}/p/${token}`, copy: "copy", at: 1 } },
  );
  await Bun.write(join(dirname(app.path), "shared-pages", "copy.html"), "<p>Bosch</p>");
  const opened = await app.request(`/p/${token}`, { headers });
  expect(opened.status).toBe(200);
  expect(await opened.text()).toBe("<p>Bosch</p>");
  expect((await app.request(`/p/${"t".repeat(43)}`, { headers })).status).toBe(404);
  expect((await app.request("/api/pages/jobs", { headers })).status).toBe(401);
  expect((await app.write("/api/pages/jobs/share", {}, { ...headers, origin })).status).toBe(401);
  app.chitti.dispatch(crypto.randomUUID(), { type: "page.unshare", pageId: "jobs" });
  const off = await app.request(`/p/${token}`, { headers });
  expect(off.status).toBe(404);
  expect(await off.text()).toContain("This page isn't shared anymore");
});

test("a public Android notification answer passes the device guard and catches up with its card close", async () => {
  const native = await nativeFixture();
  const { deviceId } = await native.enroll((await native.issue()).code);
  const { challenge } = await native.challenge(deviceId);
  const session = await native.post("session", { deviceId, challenge, signature: native.prove(challenge) });
  expect(session.status).toBe(200);
  const { token } = await session.json();
  const headers = { ...native.headers, "x-chitti-device": token };
  const itemId = "pick-one";
  native.chitti.log.append({
    type: "item.added",
    item: {
      kind: "card",
      id: itemId,
      botId: "infra",
      at: Date.now(),
      card: { type: "question", prompt: "Which?", options: [{ key: "A", label: "First" }] },
      answer: null,
    },
  });
  const after = native.chitti.log.state().seq;
  const commandId = `notif-${crypto.randomUUID()}`;
  const answer = { type: "option", key: "A" };
  const command = { type: "card.answer", botId: "infra", itemId, answer };
  const respond = (headers: Record<string, string>) => native.write("/api/commands", { commandId, command }, headers);
  expect((await respond({ ...headers, origin: "https://foreign.example.test" })).status).toBe(403);
  expect((await respond({ ...headers, origin, "sec-fetch-site": "same-site" })).status).toBe(403);
  expect((await respond({ ...native.headers, origin })).status).toBe(401);
  expect(native.chitti.log.state().cards[itemId]?.status).toBe("open");
  const accepted = await respond(headers);
  expect(accepted.status).toBe(200);
  expect(await accepted.json()).toEqual({ commandId, ok: true });

  const { socket, opened } = connectSocket(Number(native.server.url.port), "/ws", headers);
  await opened;
  const catchup = new Promise((resolve) => {
    socket.onmessage = (event) => resolve(JSON.parse(String(event.data)));
  });
  socket.send(JSON.stringify({ type: "hello", after, catchup: true, cardLedger: true }));
  expect(await catchup).toMatchObject({
    type: "catchup",
    events: expect.arrayContaining([
      expect.objectContaining({
        type: "card.closed",
        itemId,
        close: expect.objectContaining({ status: "answered", via: "notification", commandId, answer }),
      }),
    ]),
  });
});

test("native enrollment validates the P-256 SPKI and consumes the shared enrollment code once", async () => {
  const native = await nativeFixture();
  const { code } = await native.issue();
  const other = generateKeyPairSync("ec", { namedCurve: "secp384r1" }).publicKey;
  const publicKey = other.export({ format: "der", type: "spki" }).toString("base64");
  expect((await native.post("enrol", { code, name: "My Pixel", publicKey })).status).toBe(400);
  const { deviceId } = await native.enroll(code);
  expect(deviceId).toMatch(/^[0-9a-f-]{36}$/);
  await nativeError(
    await native.post("enrol", { code, name: "My Pixel", publicKey: native.publicKey }),
    "code_invalid",
  );
  expect((await native.registration(code)).status).toBe(401);
  const { devices } = await (await native.settings()).json();
  expect(devices).toEqual([
    {
      id: deviceId,
      name: "My Pixel",
      route: "android",
      addedAt: devices[0].addedAt,
      lastUsedAt: devices[0].addedAt,
      current: false,
    },
  ]);

  const { code: expired, expiresAt } = await native.issue();
  setSystemTime(new Date(expiresAt));
  await nativeError(
    await native.post("enrol", { code: expired, name: "My Pixel", publicKey: native.publicKey }),
    "code_invalid",
  );
});

test("a pending phone is refused on sign-in, HTTP, commands and sockets until a trusted session approves it", async () => {
  const app = await nativeFixture();
  const issued = await app.issue("android");
  expect((await app.registration(issued.code)).status).toBe(401);
  const request = await app.redeem(issued.code);
  const { requestId, deviceId } = request;
  expect(request).toMatchObject({
    host: "Pairing test Mac",
    route: "cloudflare",
    status: "pending",
    requestId: deviceId,
  });
  expect(await app.status(requestId)).toBe("pending");
  const listed = WebDevices.parse(await (await app.settings()).json());
  expect(listed.devices).toEqual([]);
  expect(listed.deviceRequests).toEqual([
    {
      requestId,
      route: "cloudflare",
      name: "My Pixel",
      match: expect.stringMatching(/^\d{6}$/),
      expiresAt: request.expiresAt,
      codeMadeAt: issued.expiresAt - 10 * 60_000,
    },
  ]);
  await nativeError(await app.post("challenge", { deviceId }), "device_pending");
  const proof = randomBytes(32).toString("base64");
  await nativeError(
    await app.post("session", { deviceId, challenge: proof, signature: app.prove(proof) }),
    "device_pending",
  );
  const headers = { ...app.headers, "x-chitti-device": deviceId };
  for (const path of ["/api/state", "/api/devices", "/api/device-connection", "/api/phone/requests"])
    expect((await app.request(path, { headers })).status).toBe(401);
  expect((await app.decide(requestId, "device.approve", headers)).status).toBe(401);
  for (const path of ["/ws", "/browser/infra", "/vnc"])
    expect(await upgrade(Number(app.server.url.port), path, { ...headers, host: publicHost })).toBe(
      "HTTP/1.1 401 Unauthorized",
    );
  const publicBrowser = await app.publicHeaders();
  expect(
    WebDevices.parse(await (await app.request("/api/devices", { headers: publicBrowser })).json()).deviceRequests,
  ).toBeUndefined();
  expect(await (await app.decide(requestId, "device.approve", publicBrowser)).json()).toMatchObject({ ok: false });
  expect(await app.status(requestId)).toBe("pending");

  expect(await (await app.decide(requestId, "device.approve")).json()).toMatchObject({ ok: true });
  expect(await app.status(requestId)).toBe("approved");
  expect(WebDevices.parse(await (await app.settings()).json()).deviceRequests).toBeUndefined();
  const { challenge } = await app.challenge(deviceId);
  const auth = await app.post("session", { deviceId, challenge, signature: app.prove(challenge) });
  expect(auth.status).toBe(200);
  const { token } = await auth.json();
  const state = await app.request("/api/state", { headers: { ...app.headers, "x-chitti-device": token } });
  expect(state.status).toBe(200);
  expect(await state.json()).toMatchObject({ hostName: "Pairing test Mac" });
  const listRoute = async () =>
    WebDevices.parse(await (await app.settings()).json()).devices.find(({ id }) => id === deviceId);
  expect(await listRoute()).toMatchObject({ lastRoute: "cloudflare", lastRouteAt: expect.any(Number) });
  const direct = await app.request("/api/device-connection", { headers: { "x-chitti-device": token } });
  expect(await direct.json()).toEqual({ host: "Pairing test Mac", route: "tailscale" });
  expect(await listRoute()).toMatchObject({ lastRoute: "tailscale", lastRouteAt: expect.any(Number) });
});

for (const final of ["denied", "expired"] as const) {
  test(`a phone whose request is ${final} disappears, cannot sign in and cannot reuse the code`, async () => {
    const app = await nativeFixture();
    const { code } = await app.issue("android");
    const request = await app.redeem(code);
    if (final === "denied")
      expect(await (await app.decide(request.requestId, "device.deny")).json()).toMatchObject({ ok: true });
    else setSystemTime(new Date(request.expiresAt));
    expect(await app.status(request.requestId)).toBe(final);
    expect(await (await app.decide(request.requestId, "device.approve")).json()).toMatchObject({ ok: false });
    expect(WebDevices.parse(await (await app.settings()).json())).toMatchObject({ devices: [] });
    expect(WebDevices.parse(await (await app.settings()).json()).deviceRequests).toBeUndefined();
    await nativeError(await app.post("challenge", { deviceId: request.deviceId }), "device_removed");
    await nativeError(await app.post("enrol", { code, name: "My Pixel", publicKey: app.publicKey }), "code_invalid");
  });
}

test("the phone can cancel its own pending request, and the code stays spent", async () => {
  const app = await nativeFixture();
  const { code } = await app.issue("android");
  const request = await app.redeem(code);
  const cancel = (headers: Record<string, string>) =>
    app.request(`/api/devices/native/pending/${request.requestId}`, { method: "DELETE", headers });
  const browser = await cancel({ ...app.headers, origin: "https://elsewhere.example" });
  expect(browser.status).toBe(403);
  expect(await app.status(request.requestId)).toBe("pending");
  const cancelled = await cancel(app.headers);
  expect(cancelled.headers.get("cache-control")).toBe("no-store");
  expect(NativeDevicePairingStatus.parse(await cancelled.json()).status).toBe("denied");
  expect(await app.status(request.requestId)).toBe("denied");
  expect(WebDevices.parse(await (await app.settings()).json()).deviceRequests).toBeUndefined();
  expect(await (await app.decide(request.requestId, "device.approve")).json()).toMatchObject({ ok: false });
  await nativeError(await app.post("challenge", { deviceId: request.deviceId }), "device_removed");
  await nativeError(await app.post("enrol", { code, name: "My Pixel", publicKey: app.publicKey }), "code_invalid");
});

test("the approval number matches Android's P-256 fixture", async () => {
  const app = await nativeFixture();
  const code = "0123-4567-89ab-cdef";
  const hash = createHash("sha256").update("0123456789ABCDEF").digest("hex");
  using db = new Database(app.path);
  db.run("INSERT INTO device_codes (hash, rp, expiresAt, purpose) VALUES (?, ?, ?, 'android')", [
    hash,
    publicHost,
    Date.now() + 60_000,
  ]);
  const spki =
    "3059301306072a8648ce3d020106082a8648ce3d03010703420004" +
    "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296" +
    "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5";
  const { requestId } = await app.redeem(code, Buffer.from(spki, "hex").toString("base64"));
  const requests = WebDevices.parse(await (await app.settings()).json()).deviceRequests;
  expect(requests?.map(({ requestId, match }) => ({ requestId, match }))).toEqual([{ requestId, match: "912751" }]);
});

test("native sign-in rejects wrong, expired and spent challenges and bad signatures", async () => {
  const native = await nativeFixture();
  const { deviceId } = await native.enroll((await native.issue()).code);
  const now = Date.now();
  setSystemTime(new Date(now));
  const current = await native.challenge(deviceId);
  expect(current.expiresAt).toBe(now + 60_000);
  expect(Buffer.from(current.challenge, "base64").length).toBe(32);
  const badChallenge = randomBytes(32).toString("base64");
  await nativeError(
    await native.post("session", { deviceId, challenge: badChallenge, signature: native.prove(badChallenge) }),
    "challenge_invalid",
  );
  const anotherKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
  const badSignature = signChallenge("sha256", Buffer.from(current.challenge, "base64"), anotherKey).toString("base64");
  await nativeError(
    await native.post("session", { deviceId, challenge: current.challenge, signature: badSignature }),
    "signature_invalid",
  );
  await nativeError(
    await native.post("session", {
      deviceId,
      challenge: current.challenge,
      signature: native.prove(current.challenge),
    }),
    "challenge_invalid",
  );

  const expired = await native.challenge(deviceId);
  setSystemTime(new Date(expired.expiresAt));
  await nativeError(
    await native.post("session", {
      deviceId,
      challenge: expired.challenge,
      signature: native.prove(expired.challenge),
    }),
    "challenge_invalid",
  );
  const currentAgain = await native.challenge(deviceId);
  const proof = { deviceId, challenge: currentAgain.challenge, signature: native.prove(currentAgain.challenge) };
  const session = await native.post("session", proof);
  expect(session.status).toBe(200);
  expect(session.headers.get("set-cookie")).toBeNull();
  const { token, expiresAt } = await session.json();
  expect(typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token)).toBe(true);
  expect(expiresAt).toBe(Date.now() + 30 * 86_400_000);
  await nativeError(await native.post("session", proof), "challenge_invalid");
  const headers = { ...native.headers, "x-chitti-device": token };
  expect((await native.request("/api/me", { headers })).status).toBe(200);
  expect(
    (await native.request("/api/me", { headers: { ...native.headers, cookie: `__Host-chitti_device=${token}` } }))
      .status,
  ).toBe(401);
  setSystemTime(new Date(expiresAt));
  await nativeError(await native.request("/api/me", { headers }), "session_expired");
});

test("native device removal revokes its token, open socket, pending challenge and push registration", async () => {
  const native = await nativeFixture();
  const { deviceId } = await native.enroll((await native.issue()).code);
  const current = await native.challenge(deviceId);
  const session = await native.post("session", {
    deviceId,
    challenge: current.challenge,
    signature: native.prove(current.challenge),
  });
  expect(session.status).toBe(200);
  const { token } = await session.json();
  const headers = { ...native.headers, "x-chitti-device": token };
  await nativeError(
    await native.request("/api/me", { headers: { ...headers, "x-chitti-device": "invalid" } }),
    "session_expired",
  );
  const { socket, opened, closed } = connectSocket(Number(native.server.url.port), "/ws", headers);
  await opened;
  const device = { id: deviceId, name: "My Pixel", platform: "android", pushToken: "synthetic-registration" };
  async function register(id: string) {
    const commandId = crypto.randomUUID();
    const receipt = new Promise(
      (resolve) =>
        (socket.onmessage = (event) => {
          const message = JSON.parse(String(event.data));
          if (message.type === "receipt" && message.receipt.commandId === commandId) resolve(message.receipt);
        }),
    );
    socket.send(
      JSON.stringify({ type: "command", commandId, command: { type: "device.register", device: { ...device, id } } }),
    );
    return { commandId, receipt: await receipt };
  }
  const wrong = await register(crypto.randomUUID());
  expect(wrong.receipt).toEqual({
    commandId: wrong.commandId,
    ok: false,
    error: "Register push using the enrolled Android device ID.",
  });
  const registered = await register(deviceId);
  expect(registered.receipt).toEqual({ commandId: registered.commandId, ok: true });
  expect(native.chitti.log.state().devices[deviceId]).toMatchObject(device);

  const pending = await native.challenge(deviceId);
  expect((await native.write(`/api/devices/${deviceId}`, {}, {}, "DELETE")).status).toBe(204);
  expect(await closed).toBe(4403);
  expect(native.chitti.log.state().devices[deviceId]).toBeUndefined();
  await nativeError(await native.request("/api/me", { headers }), "device_removed");
  await nativeError(await native.post("challenge", { deviceId }), "device_removed");
  await nativeError(
    await native.post("session", {
      deviceId,
      challenge: pending.challenge,
      signature: native.prove(pending.challenge),
    }),
    "device_removed",
  );
  expect(await upgrade(Number(native.server.url.port), "/ws", { ...headers, host: publicHost })).toBe(
    "HTTP/1.1 401 Unauthorized",
  );
});

test("authentication counts IPv6 by /64 and trusts the Worker IP only on the exact public route", async () => {
  const app = await boot({ useAccess: false, privateWhoIs: async () => null });
  const attempt = (ip: string, marker?: string) =>
    app.write(
      "/api/devices/native/challenge",
      { deviceId: "dab26fc0-9c70-4c89-8c7b-d7621f137ec9" },
      {
        host: publicHost,
        "x-chitti-client-ip": ip,
        ...(marker ? { "x-chitti-public-origin": marker } : {}),
      },
    );
  for (let i = 0; i < 20; i++)
    await nativeError(await attempt(`2001:db8:42:1::${i.toString(16)}`, origin), "device_removed");
  expect((await attempt("2001:0db8:0042:0001::ffff", origin)).status).toBe(429);
  expect((await attempt("2001:db8:42:2::1", origin)).status).toBe(401);
  for (let i = 0; i < 20; i++)
    expect((await attempt(`198.51.100.${i}`, i % 2 ? "https://wrong.example.test" : undefined)).status).toBe(401);
  expect((await attempt("198.51.100.21", "https://wrong.example.test")).status).toBe(429);
  expect((await attempt("198.51.100.22")).status).toBe(429);
  expect((await attempt("198.51.100.22", origin)).status).toBe(401);

  const local = await boot({ useAccess: false, privateWhoIs: trustTailnet });
  const directly = await local.write("/api/devices/native/challenge", {}, { "x-chitti-client-ip": "198.51.100.22" });
  expect(directly.status).toBe(404);
  const mismatched = await local.request("/api/me", {
    headers: { "x-chitti-client-ip": "198.51.100.22", "x-chitti-public-origin": "https://wrong.example.test" },
  });
  expect(await mismatched.json()).toEqual({ user: email });
});

test("the browser and Android share an attempt limit only for the same valid code", async () => {
  const app = await nativeFixture();
  const limitedCode = (await app.issue()).code;
  const wrongCurve = generateKeyPairSync("ec", { namedCurve: "secp384r1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64");
  for (let i = 0; i < 4; i++) {
    expect((await app.registration(limitedCode)).status).toBe(200);
    expect((await app.post("enrol", { code: limitedCode, name: "Pixel", publicKey: wrongCurve })).status).toBe(400);
  }
  expect((await app.registration(limitedCode)).status).toBe(429);
  expect((await app.post("enrol", { code: limitedCode, name: "Pixel", publicKey: app.publicKey })).status).toBe(429);
  const fresh = (await app.issue()).code;
  expect((await app.registration(fresh)).status).toBe(200);
  await app.enroll(fresh);
});

test("each IP has an outstanding challenge limit and keeps its active WebAuthn and Android proofs", async () => {
  const app = await nativeFixture();
  const android = await app.enroll((await app.issue()).code);
  const key = testPasskey(origin);
  const { code } = await app.issue();
  const registered = await readOptions(await app.registration(code));
  const initial = await app.write(
    "/api/device-auth/enroll/verify",
    { flow: registered.flow, credential: key.register(registered.options.challenge) },
    { ...app.headers, origin },
  );
  expect(initial.status).toBe(200);
  const startWeb = (ip: string) =>
    app.write(
      "/api/device-auth/sign-in/options",
      {},
      {
        ...app.headers,
        origin,
        "x-chitti-client-ip": ip,
      },
    );
  const startNative = (ip: string) =>
    app.post("challenge", { deviceId: android.deviceId }, { "x-chitti-client-ip": ip });
  const ownerIp = "192.0.2.31";
  const web = await readOptions(await startWeb(ownerIp));
  const native = await (await startNative(ownerIp)).json();
  for (let i = 1; i < 8; i++) {
    expect((await startWeb(ownerIp)).status).toBe(200);
    expect((await startNative(ownerIp)).status).toBe(200);
  }
  expect((await startWeb(ownerIp)).status).toBe(429);
  expect((await startNative(ownerIp)).status).toBe(429);
  for (let i = 0; i < 260; i++) {
    const ip = `2001:db8:3:${i.toString(16)}::1`;
    expect((await startWeb(ip)).status).toBe(200);
    expect((await startNative(ip)).status).toBe(200);
  }
  expect(
    (
      await app.write(
        "/api/device-auth/sign-in/verify",
        { flow: web.flow, credential: key.assert(web.options.challenge, 1) },
        { ...app.headers, origin },
      )
    ).status,
  ).toBe(200);
  expect(
    (
      await app.post("session", {
        deviceId: android.deviceId,
        challenge: native.challenge,
        signature: app.prove(native.challenge),
      })
    ).status,
  ).toBe(200);
  expect((await startWeb(ownerIp)).status).toBe(200);
  expect((await startNative(ownerIp)).status).toBe(200);
});

test("a new Android session replaces the previous token and closes its socket", async () => {
  const native = await nativeFixture();
  const { deviceId } = await native.enroll((await native.issue()).code);
  async function session() {
    const { challenge } = await native.challenge(deviceId);
    const response = await native.post("session", { deviceId, challenge, signature: native.prove(challenge) });
    expect(response.status).toBe(200);
    return { ...native.headers, "x-chitti-device": (await response.json()).token as string };
  }
  const old = await session();
  const socket = connectSocket(Number(native.server.url.port), "/ws", old);
  await socket.opened;
  const renewed = await session();
  await nativeError(await native.request("/api/me", { headers: old }), "session_expired");
  expect(await socket.closed).toBe(4401);
  expect((await native.request("/api/me", { headers: renewed })).status).toBe(200);
  const upload = await native.request("/api/bots/infra/files?name=phone.txt", {
    method: "POST",
    headers: { ...renewed, "content-type": "text/plain", "x-chitti": "1" },
    body: "Fixture attachment",
  });
  expect(upload.status).toBe(200);
  const fromPhone = await (await native.request("/api/devices", { headers: renewed })).json();
  expect(fromPhone.devices.map(({ id, current }: { id: string; current: boolean }) => ({ id, current }))).toEqual([
    { id: deviceId, current: true },
  ]);
});

test("the device list marks only the requesting device as current", async () => {
  const app = await boot({ useAccess: false });
  const anonymous = await (await app.settings()).json();
  expect(anonymous.devices).toEqual([]);
  const first = await app.publicHeaders();
  const second = await app.publicHeaders();
  const list = async (headers?: Record<string, string>) =>
    (await (await app.request("/api/devices", { headers })).json()).devices as { id: string; current: boolean }[];
  const trusted = await list();
  expect(trusted.map(({ current }) => current)).toEqual([false, false]);
  const one = (await list(first)).filter(({ current }) => current);
  const two = (await list(second)).filter(({ current }) => current);
  expect(one.length).toBe(1);
  expect(two.length).toBe(1);
  expect([one[0]!.id, two[0]!.id].sort()).toEqual(trusted.map(({ id }) => id).sort());
});

test("API writes reject foreign origins and unmarked uploads or non-JSON bodies on every route", async () => {
  const publicApp = await boot({ useAccess: false });
  const publicHeaders = await publicApp.publicHeaders();
  for (const [app, headers] of [
    [publicApp, publicHeaders],
    [publicApp, {}],
    [await boot({ useAccess: false, privateWhoIs: trustTailnet }), {}],
  ] as const) {
    const allowedOrigin = "origin" in headers ? origin : app.server.url.origin;
    for (const path of [
      "/api/commands",
      "/api/bots/infra/files?name=fixture.txt",
      "/api/connections/accounts",
      "/api/connections/servers",
      "/api/connections/probe",
      "/api/connections/accounts/vercel/main/check",
      "/api/tidy",
      "/api/kriyan/connect",
    ]) {
      const upload = path.includes("/files?");
      for (const [origin, contentType, uploadHeader] of [
        ["https://foreign.example.test", "text/plain", false],
        ["https://foreign.example.test", "application/json", upload],
        [allowedOrigin, "text/plain", false],
      ] as const) {
        const response = await app.request(path, {
          method: "POST",
          headers: {
            ...headers,
            origin,
            "content-type": contentType,
            ...(uploadHeader ? { "x-chitti": "1" } : {}),
          },
          body: "{}",
        });
        expect(response.status).toBe(403);
      }
    }
    if (!("origin" in headers)) {
      const port = Number(app.server.url.port);
      expect(
        await upgrade(port, "/ws", {
          host: app.server.url.host,
          origin: "https://foreign.example.test",
        }),
      ).toBe("HTTP/1.1 403 Forbidden");
    }
    const upload = await app.request("/api/bots/infra/files?name=allowed.txt", {
      method: "POST",
      headers: { ...headers, origin: allowedOrigin, "content-type": "text/plain", "x-chitti": "1" },
      body: "Fixture attachment",
    });
    expect(upload.status).toBe(200);
  }
});

test("the web Composer upload and a bodyless call answer pass the write guard", async () => {
  const app = await boot({ useAccess: false });
  const headers = await app.publicHeaders();
  const file = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" });
  const uploaded = await app.request("/api/bots/infra/files?name=browser.png", {
    method: "POST",
    headers: { ...headers, "x-chitti": "1" },
    body: file,
  });
  expect(uploaded.status).toBe(200);
  const { path } = await uploaded.json();
  expect(path).toMatch(/browser\.png$/);

  const answered = await app.request("/api/calls/aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa/answer", {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
  });
  expect(answered.status).toBe(409);
  expect(await answered.json()).toEqual({ ok: false, error: "That call isn't ringing anymore." });
});

test("public account sign-in stays on the hosted page and Kriyan still consumes state once", async () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-callback-"));
  running.push(() => rmSync(home, { recursive: true, force: true }));
  const starts: [string, string][] = [];
  const accounts: Accounts = {
    connections: async () => [
      { id: "vercel_1", integration: "vercel", name: "main", identityLabel: null, lastHealth: { status: "expired" } },
    ],
    tools: async () => [],
    schema: async () => null,
    call: async () => ({ text: "", isError: false }),
    removeAccount: async () => {},
    renameAccount: async () => {},
    addAccount: async (integration, name) => {
      starts.push([integration, name]);
      return { url: "https://connect.example.test/link/vercel", id: "vercel_2" };
    },
  };
  const exchanged: string[] = [];
  const auth = kriyanAuth({
    file: join(home, "kriyan.json"),
    mcp: "https://planner.example.test/mcp",
    fetcher: (async (input, init) => {
      const path = new URL(String(input)).pathname;
      const base = "https://planner.example.test";
      if (path === "/.well-known/oauth-protected-resource/mcp")
        return Response.json({ resource: `${base}/mcp`, authorization_servers: [base] });
      if (path === "/.well-known/oauth-authorization-server")
        return Response.json({
          authorization_endpoint: `${base}/authorize`,
          registration_endpoint: `${base}/register`,
          token_endpoint: `${base}/token`,
        });
      if (path === "/register") return Response.json({ client_id: "fixture" });
      if (path === "/token") {
        exchanged.push(new URLSearchParams(String(init?.body)).get("code") ?? "");
        return Response.json({ access_token: "fixture", expires_in: 3600 });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch,
  });
  const app = await boot({
    useAccess: false,
    integrations: { accounts, kriyan: { auth, client: kriyanMcp(auth.token) } },
  });
  const headers = await app.publicHeaders();
  const { origin: _origin, ...ingress } = app.headers;
  ingress["sec-fetch-site"] = "cross-site";
  const connect = async (start: string) => {
    const response = await app.write(start, { app: "vercel", reconnect: "main" }, headers);
    expect(response.status).toBe(200);
    return new URL((await response.json()).url).searchParams.get("state")!;
  };
  const callback = (path: string, state: string) =>
    app.request(`${path}?${new URLSearchParams({ state, code: "fixture-code" })}`, {
      headers: ingress,
      redirect: "manual",
    });
  expect((await app.write("/api/connections/accounts", {}, app.headers)).status).toBe(401);
  const connected = await app.write("/api/connections/accounts", { app: "vercel", reconnect: "main" }, headers);
  expect(connected.status).toBe(200);
  expect(await connected.json()).toEqual({ url: "https://connect.example.test/link/vercel", account: "main" });
  expect(starts).toEqual([["vercel", "main"]]);
  const path = "/api/kriyan/callback";
  expect((await app.write("/api/kriyan/connect", {}, app.headers)).status).toBe(401);
  expect((await callback(path, "unrecorded")).status).toBe(403);
  const issued = await connect("/api/kriyan/connect");
  expect((await callback("/api/connections/callback", issued)).status).toBe(403);
  const response = await callback(path, issued);
  expect(response.status).toBe(303);
  expect(response.headers.get("location")).toBe("/connections");
  expect(response.headers.get("referrer-policy")).toBe("no-referrer");
  expect((await callback(path, issued)).status).toBe(403);
  expect(exchanged).toEqual(["fixture-code"]);
  const late = await connect("/api/kriyan/connect");
  setSystemTime(new Date(Date.now() + 600_001));
  expect((await callback(path, late)).status).toBe(403);
  const afterRemoval = await connect("/api/kriyan/connect");
  const {
    devices: [device],
  } = await (await app.settings()).json();
  expect((await app.write(`/api/devices/${device.id}`, {}, {}, "DELETE")).status).toBe(204);
  expect((await callback(path, afterRemoval)).status).toBe(403);
  expect(exchanged).toEqual(["fixture-code"]);
});

test("the shipped Android Composer uploads its Blob with the native transport headers only", async () => {
  const app = await boot({ useAccess: false, privateWhoIs: trustTailnet });
  const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  const file = new Blob([bytes], { type: "image/png" });
  const path = "/api/bots/infra/files?name=android.png";
  const browserRequests: Record<string, string>[] = [
    { "sec-fetch-site": "cross-site", "x-chitti": "1" },
    { "sec-fetch-site": "same-site", "x-chitti": "1" },
    { origin: "https://foreign.example.test" },
    { cookie: "legacy=1", "user-agent": "okhttp/4.9.2" },
    { "user-agent": "Mozilla/5.0" },
  ];
  for (const headers of browserRequests) {
    const rejected = await app.request(path, { method: "POST", headers, body: file });
    expect(rejected.status).toBe(403);
  }
  const response = await app.request(path, { method: "POST", headers: { "user-agent": "okhttp/4.9.2" }, body: file });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ path: "files/android.png" });
  const get = await app.request("/api/bots/infra/page/files/android.png");
  expect(await get.bytes()).toEqual(bytes);
});

test("browser requests cannot drain the phone queue before the shipped Android poll", async () => {
  const app = await boot({ useAccess: false, privateWhoIs: trustTailnet });
  app.chitti.dispatch(crypto.randomUUID(), { type: "bot.update", botId: "infra", patch: { apps: ["phone.calendar"] } });
  app.chitti.dispatch(crypto.randomUUID(), {
    type: "device.register",
    device: { id: "phone-fixture", name: "Pixel", platform: "android", pushToken: null, plugins: ["calendar"] },
  });
  const controller = new AbortController();
  const awake = Promise.withResolvers<void>();
  const off = app.chitti.phone.onWake(awake.resolve);
  const task = app.chitti.phone.call(
    { botId: "infra", signal: controller.signal },
    "calendar",
    { action: "calendars" },
    null,
  );
  try {
    await awake.promise;
    const path = "/api/phone/requests?device=phone-fixture";
    const browserRequests: Record<string, string>[] = [
      { "sec-fetch-site": "cross-site", "x-chitti": "1" },
      { "sec-fetch-site": "same-site", "x-chitti": "1" },
      { "sec-fetch-site": "none" },
      { origin: "https://foreign.example.test" },
      { "user-agent": "Mozilla/5.0" },
    ];
    for (const headers of browserRequests) expect((await app.request(path, { headers })).status).toBe(403);
    expect((await app.request("/api/state", { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    const response = await app.request(path, { headers: { "user-agent": "Dalvik/2.1.0 (Linux; U; Android 16)" } });
    expect(response.status).toBe(200);
    const [pending] = await response.json();
    expect(pending).toMatchObject({ botId: "infra", plugin: "calendar", action: "calendars" });
    expect(app.chitti.phone.complete({ id: pending.id, ok: true, data: [] })).toBe(true);
    expect(
      await (await app.request(path, { headers: { "user-agent": "Dalvik/2.1.0 (Linux; U; Android 16)" } })).json(),
    ).toEqual([]);
  } finally {
    off();
    controller.abort();
    await task;
  }
});

test("unrelated public traffic cannot stop a trusted session from issuing and redeeming a code", async () => {
  const app = await nativeFixture();
  const wrong = "ZZZZ-ZZZZ-ZZZZ-ZZZZ";
  for (let n = 1; n <= 310; n++) {
    const ip = `2001:db8:12:${n.toString(16)}::1`;
    const response = await app.write(
      "/api/device-auth/enroll/options",
      { code: wrong, name: "Fixture" },
      {
        ...app.headers,
        origin,
        "x-chitti-client-ip": ip,
      },
    );
    expect([401, 429]).toContain(response.status);
  }
  const ip = "192.0.2.12";
  const headers = { ...app.headers, origin, "x-chitti-client-ip": ip };
  for (let n = 0; n < 21; n++) {
    const rejected = await app.write("/api/device-auth/enroll/options", { code: wrong, name: "Fixture" }, headers);
    expect(rejected.status).toBe(n < 20 ? 401 : 429);
  }
  const trusted = await app.issue();
  const registration = await readOptions(
    await app.write(
      "/api/device-auth/enroll/options",
      {
        code: trusted.code,
        name: "Browser",
      },
      headers,
    ),
  );
  const key = testPasskey(origin);
  const credential = key.register(registration.options.challenge);
  expect(
    (await app.write("/api/device-auth/enroll/verify", { flow: registration.flow, credential }, headers)).status,
  ).toBe(200);

  const native = await app.issue();
  const response = await app.post(
    "enrol",
    { code: native.code, name: "Pixel", publicKey: app.publicKey },
    { "x-chitti-client-ip": ip },
  );
  expect(response.status).toBe(200);
  const { requestId } = NativeDevicePairing.parse(await response.json());
  expect(await (await app.decide(requestId, "device.approve")).json()).toMatchObject({ ok: true });
  const listed = (await (await app.settings()).json()).devices as { name: string }[];
  expect(listed.map((device) => device.name).sort()).toEqual(["Browser", "Pixel"]);
});
