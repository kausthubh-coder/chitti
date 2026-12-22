import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createChitti } from "../app.ts";
import { FakeHarness } from "../harness/fakeHarness.ts";
import { startHttp } from "../http/server.ts";
import { trustLocal } from "../http/whoIs.ts";
import { reserveTestPort } from "../testFixtures.ts";
import { fakeOp, fakeToken } from "./fakeOp.ts";
import type { PasskeyStore } from "./passkeys.ts";
import { onePassword } from "./vault.ts";

const running: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of running.splice(0)) await stop();
});

function boot() {
  const home = mkdtempSync(join(tmpdir(), "chitti-add-login-"));
  const reservation = reserveTestPort();
  const port = reservation.port;
  const op = fakeOp([
    {
      id: "github-item",
      title: "GitHub",
      url: "https://github.com",
      username: "kausthubh",
      password: "existing-test-value",
    },
  ]);
  const chitti = createChitti({
    home,
    toolsBaseUrl: `http://127.0.0.1:${port}`,
    harnesses: { codex: new FakeHarness("codex", 5, 0), claude: new FakeHarness("claude", 5, 0) },
    logins: {
      source: onePassword(fakeToken(), op.command),
      passkeys: { attach: async () => {}, sites: async () => [] } as unknown as PasskeyStore,
    },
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
  running.push(async () => {
    server.stop(true);
    await chitti.close();
  });
  const post = (body: unknown, headers: Record<string, string> = { "x-chitti": "1" }, path = "/api/logins") =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  return { home, port, op, post };
}

test("adding a login saves it to the agent vault under the site's host, and the password stays out of the log", async () => {
  const { home, port, op, post } = boot();
  const response = await post({
    host: "https://Account.Cengage.com/login",
    username: "student@ncsu.edu",
    password: "private-test-value",
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body).toEqual({ ok: true, host: "account.cengage.com", id: "fake-2" });
  expect(op.logins.at(-1)).toEqual({
    vault: "agent",
    id: "fake-2",
    title: "account.cengage.com",
    url: "https://account.cengage.com",
    username: "student@ncsu.edu",
    password: "private-test-value",
  });
  const view = (await (await fetch(`http://127.0.0.1:${port}/api/connections`)).json()) as {
    logins: { id: string; host: string; account: string | null }[];
  };
  expect(view.logins.map((l) => [l.id, l.host, l.account])).toEqual([
    ["fake-2", "account.cengage.com", "student@ncsu.edu"],
    ["github-item", "github.com", "kausthubh"],
  ]);
  const logFiles = readdirSync(home).filter((f) => f.startsWith("events.sqlite"));
  expect(logFiles.length).toBeGreaterThan(0);
  for (const f of logFiles) expect(readFileSync(join(home, f)).includes("private-test-value")).toBe(false);
});

test("a login for a host already in the vault is refused and nothing is written", async () => {
  const { op, post } = boot();
  const response = await post({ host: "github.com", username: "other", password: "private-test-value" });
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ ok: false, error: "A login for github.com is already in the agent vault." });
  expect(op.calls.some((args) => args[1] === "create")).toBe(false);
});

test("an address that isn't a website is refused before 1Password is asked", async () => {
  const { op, post } = boot();
  const response = await post({ host: "my bank", username: "me", password: "private-test-value" });
  expect(await response.json()).toEqual({ ok: false, error: "Enter the website's address, like github.com." });
  expect(op.calls).toEqual([]);
});

test("a login form without Chitti's header or from another origin is forbidden", async () => {
  const { op, post } = boot();
  const fields = { host: "example.com", username: "me", password: "private-test-value" };
  expect((await post(fields, {})).status).toBe(403);
  expect((await post(fields, { "x-chitti": "1", origin: "https://evil.example" })).status).toBe(403);
  expect(op.calls).toEqual([]);
});

test("connecting and disconnecting 1Password shows on the page, and the token stays out of the log and the answer", async () => {
  const { home, port, op, post } = boot();
  const token = "ops_private-connect-token-value";
  const status = async () =>
    ((await (await fetch(`http://127.0.0.1:${port}/api/connections`)).json()) as { onePassword: unknown }).onePassword;
  expect(await status()).toEqual({
    state: "connected",
    problem: null,
    vaults: [{ name: "agent", logins: 1, cards: 0 }],
  });

  expect(await (await post({}, undefined, "/api/one-password/disconnect")).json()).toEqual({ ok: true });
  expect(await status()).toEqual({ state: "off", problem: "1Password isn't connected.", vaults: [] });

  const typo = await post({ token: "my password" }, undefined, "/api/one-password/connect");
  expect(typo.status).toBe(400);
  expect((await post({ token }, {}, "/api/one-password/connect")).status).toBe(403);
  expect(await status()).toMatchObject({ state: "off" });

  const connected = await (await post({ token }, undefined, "/api/one-password/connect")).text();
  expect(JSON.parse(connected)).toEqual({ ok: true });
  expect(await status()).toEqual({
    state: "connected",
    problem: null,
    vaults: [{ name: "agent", logins: 1, cards: 0 }],
  });
  expect(op.calls.flat().join(" ")).not.toContain(token);
  for (const f of readdirSync(home).filter((name) => name.startsWith("events.sqlite")))
    expect(readFileSync(join(home, f)).includes(token)).toBe(false);
});
