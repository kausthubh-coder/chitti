import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot } from "@chitti/core/protocol";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { reserveTestPort } from "../testFixtures.ts";
import { fakeOp, fakeToken } from "./fakeOp.ts";
import { passkeyStore } from "./passkeys.ts";
import { onePassword } from "./vault.ts";

const running: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of running.splice(0)) await stop();
});

const EXPIRES = Date.UTC(2027, 9, 24, 22, 41, 9);
const EXPIRES_CHROME = (EXPIRES + 11_644_473_600_000) * 1000;
const school: Bot = {
  id: "school",
  color: "orange",
  blob: 0,
  job: "",
  task: "",
  apps: [],
  skills: [],
  createdAt: 1,
};

async function boot() {
  const home = mkdtempSync(join(tmpdir(), "chitti-sign-ins-"));
  const reservation = reserveTestPort();
  const port = reservation.port;
  mkdirSync(join(home, "browsers", "school", "Default"), { recursive: true });
  const db = new Database(join(home, "browsers", "school", "Default", "Cookies"));
  db.run(
    "CREATE TABLE cookies(host_key TEXT NOT NULL, name TEXT NOT NULL, is_httponly INTEGER NOT NULL, expires_utc INTEGER NOT NULL, has_expires INTEGER NOT NULL)",
  );
  const add = db.prepare("INSERT INTO cookies VALUES (?, ?, ?, ?, ?)");
  add.run("github.com", "user_session", 1, EXPIRES_CHROME, 1);
  add.run(".github.com", "_octo", 0, EXPIRES_CHROME, 1);
  add.run(".doubleclick.net", "IDE", 1, EXPIRES_CHROME, 1);
  db.close();
  const passkeys = passkeyStore(join(home, "passkeys.enc"), async () => Buffer.alloc(32, 7));
  await passkeys.remember({
    credentialId: "cred-1",
    isResidentCredential: true,
    rpId: "github.com",
    privateKey: "private-test-key",
    signCount: 0,
  });
  const chitti = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    harnesses: { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) },
    logins: { source: onePassword(fakeToken(), fakeOp().command), passkeys },
  });
  chitti.log.append({ type: "bot.created", bot: school });
  reservation.stop();
  const server = startHttp({
    port,
    host: "127.0.0.1",
    webDist: join(home, "no-web"),
    version: "test",
    chitti,
    whoIs: trustLocal,
  });
  running.push(async () => {
    server.stop(true);
    await chitti.close();
  });
  const base = `http://127.0.0.1:${port}`;
  const view = async () => (await fetch(`${base}/api/sign-ins`)).json();
  const post = async (path: string, body: unknown, headers: Record<string, string> = { "x-chitti": "1" }) => {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { view, post };
}

test("the sign-ins view lists each site a bot holds session cookies for, and Chitti's passkeys, never a key", async () => {
  const { view } = await boot();
  const body = await view();
  expect(body).toEqual({
    sessions: [{ site: "github.com", bots: [{ botId: "school", expiresAt: EXPIRES }] }],
    passkeys: [{ site: "github.com", rpId: "github.com", credentialId: "cred-1" }],
  });
  expect(JSON.stringify(body)).not.toContain("private-test-key");
});

test("Sign out deletes that bot's cookies for the site, and the site leaves the list", async () => {
  const { view, post } = await boot();
  expect(await post("/api/sign-ins/sign-out", { botId: "school", site: "github.com" })).toEqual({
    status: 200,
    body: { ok: true, removed: 2 },
  });
  expect((await view()).sessions).toEqual([]);
  expect((await post("/api/sign-ins/sign-out", { botId: "inbox", site: "github.com" })).body).toEqual({
    ok: false,
    error: "That bot doesn't exist.",
  });
  expect((await post("/api/sign-ins/sign-out", { botId: "school", site: "gist.github.com" })).body).toEqual({
    ok: false,
    error: "That isn't a site.",
  });
});

test("Remove passkey forgets Chitti's copy once; a second try says it's already gone", async () => {
  const { view, post } = await boot();
  const forget = { rpId: "github.com", credentialId: "cred-1" };
  expect((await post("/api/sign-ins/forget-passkey", forget)).body).toEqual({ ok: true });
  expect((await view()).passkeys).toEqual([]);
  expect((await post("/api/sign-ins/forget-passkey", forget)).body).toEqual({
    ok: false,
    error: "That passkey is already gone.",
  });
});

test("Sign out and Remove passkey need Chitti's header and the same origin", async () => {
  const { view, post } = await boot();
  expect((await post("/api/sign-ins/sign-out", { botId: "school", site: "github.com" }, {})).status).toBe(403);
  expect(
    (
      await post(
        "/api/sign-ins/forget-passkey",
        { rpId: "github.com", credentialId: "cred-1" },
        { "x-chitti": "1", origin: "https://evil.example" },
      )
    ).status,
  ).toBe(403);
  const body = await view();
  expect(body.sessions).toHaveLength(1);
  expect(body.passkeys).toHaveLength(1);
});

test("the private box route needs Chitti's header and the same origin, and refuses a card that isn't waiting", async () => {
  const { post } = await boot();
  const entry = { card: "gone", value: "typed-secret" };
  expect((await post("/api/sign-in/enter", entry, {})).status).toBe(403);
  expect((await post("/api/sign-in/enter", entry, { "x-chitti": "1", origin: "https://evil.example" })).status).toBe(
    403,
  );
  expect(await post("/api/sign-in/enter", entry)).toEqual({
    status: 409,
    body: { ok: false, error: "This card is no longer waiting." },
  });
  expect(await post("/api/sign-in/enter", { card: "gone", value: "" })).toEqual({
    status: 400,
    body: { ok: false, error: "Type it in the box first." },
  });
});
