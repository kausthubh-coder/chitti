import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "./config.ts";

const access = {
  CHITTI_ACCESS_TEAM: "test-team",
  CHITTI_ACCESS_AUD: "test-audience",
  CHITTI_ACCESS_EMAILS: "Test@Example.com, other@example.com",
  CHITTI_PUBLIC_ORIGIN: "https://chitti.example.com",
};

test("the lab seed always runs on fake harnesses, because its chats are made up", () => {
  expect(loadConfig({ PORT: "5000", CHITTI_SEED: "lab", CHITTI_HARNESS: "real" }).harness).toBe("fake");
  expect(loadConfig({ PORT: "5000", CHITTI_HARNESS: "real" }).harness).toBe("real");
  expect(() => loadConfig({})).toThrow("PORT is not set");
});

test("only a checkout's own data may trust every program on this Mac as him", () => {
  const dev = { PORT: "5000", CHITTI_HOME: "/tmp/chitti-dev" };
  expect(loadConfig(dev).trustLocal).toBe(false);
  expect(loadConfig({ ...dev, CHITTI_TRUST_LOCAL: "1" }).trustLocal).toBe(true);
  expect(() => loadConfig({ ...dev, CHITTI_TRUST_LOCAL: "1", PORT: "4870" })).toThrow("production");
  expect(() => loadConfig({ PORT: "5000", CHITTI_TRUST_LOCAL: "1" })).toThrow("production");
  expect(loadConfig({ PORT: "4870" }).trustLocal).toBe(false);
});

test("Cloudflare Access requires the team, audience, email allow list and public hostname together", () => {
  const env = { PORT: "5000", CHITTI_HOME: "/tmp/chitti-dev" };
  expect(loadConfig(env).access).toBeNull();
  expect(loadConfig({ ...env, ...access }).access).toEqual({
    issuer: "https://test-team.cloudflareaccess.com",
    audience: "test-audience",
    emails: new Set(["test@example.com", "other@example.com"]),
    publicHost: "chitti.example.com",
  });
  for (const setting of Object.keys(access)) {
    expect(() => loadConfig({ ...env, ...access, [setting]: undefined })).toThrow("Set CHITTI_ACCESS_TEAM");
  }
  expect(() => loadConfig({ ...env, ...access, CHITTI_PUBLIC_ORIGIN: "https://chitti.example.com/path" })).toThrow(
    "must be an HTTPS origin",
  );
  expect(() => loadConfig({ ...env, ...access, HOST: "0.0.0.0" })).toThrow("require HOST=127.0.0.1");
});

test("production can enable the public device gate with or without Access", () => {
  for (const production of [
    { PORT: "4870", CHITTI_HOME: "/tmp/chitti-dev" },
    { PORT: "5000", CHITTI_HOME: join(homedir(), ".chitti") },
  ]) {
    expect(loadConfig(production).publicOrigin).toBeNull();
    const publicOrigin = { CHITTI_PUBLIC_ORIGIN: access.CHITTI_PUBLIC_ORIGIN };
    expect(loadConfig({ ...production, ...publicOrigin })).toMatchObject({
      publicOrigin: publicOrigin.CHITTI_PUBLIC_ORIGIN,
      access: null,
    });
    expect(loadConfig({ ...production, ...access }).access?.publicHost).toBe("chitti.example.com");
    expect(() => loadConfig({ ...production, ...access, CHITTI_TRUST_LOCAL: "1" })).toThrow("production");
  }
});

test("public device configuration rejects non-HTTPS and ambiguous origins", () => {
  const env = { PORT: "5000", CHITTI_HOME: "/tmp/chitti-dev" };
  for (const origin of [
    "http://chitti.example.com",
    "https://chitti.example.com:443",
    "https://chitti.example.com/",
    "https://x@chitti.example.com",
  ]) {
    expect(() => loadConfig({ ...env, CHITTI_PUBLIC_ORIGIN: origin })).toThrow("must be an HTTPS origin");
  }
  expect(() => loadConfig({ ...env, ...access, CHITTI_PUBLIC_HOST: "different.example.com" })).toThrow("must match");
});

test("a public origin can never be combined with local trust", () => {
  const dev = { PORT: "5000", CHITTI_HOME: "/tmp/chitti-dev", CHITTI_TRUST_LOCAL: "1" };
  for (const configs of [{ CHITTI_PUBLIC_ORIGIN: "https://chitti.example.com" }, access])
    expect(() => loadConfig({ ...dev, ...configs })).toThrow(
      "CHITTI_TRUST_LOCAL=1 cannot be used with CHITTI_PUBLIC_ORIGIN",
    );
});

test("a dev data folder reads secrets from its own folder, and production keeps ~/.chitti/secrets", () => {
  const dev = join(tmpdir(), "chitti-dev-home");
  expect(loadConfig({ PORT: "5000", CHITTI_HOME: dev }).secretsDir).toBe(join(dev, "secrets"));
  expect(loadConfig({ PORT: "4870", CHITTI_HOME: join(homedir(), ".chitti") }).secretsDir).toBe(
    join(homedir(), ".chitti", "secrets"),
  );
  expect(loadConfig({ PORT: "5000", CHITTI_HOME: dev, CHITTI_SECRETS: "/elsewhere" }).secretsDir).toBe("/elsewhere");
});

test("manager and subscription profiles are opt-in and must name separate existing directories", () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-config-"));
  try {
    const primary = join(dir, "one");
    const secondary = join(dir, "two");
    mkdirSync(primary);
    mkdirSync(secondary);
    symlinkSync(primary, join(dir, "alias"), "junction");
    const env = { PORT: "5000" };
    expect(loadConfig(env)).toMatchObject({ manager: "opus", claudeProfiles: [] });
    const first = { ...env, CHITTI_CLAUDE_CONFIG_DIR: primary };
    expect(loadConfig(first).claudeProfiles).toEqual([realpathSync(primary)]);
    expect(
      loadConfig({ ...first, CHITTI_MANAGER: "astra", CHITTI_CLAUDE_FALLBACK_CONFIG_DIR: secondary }),
    ).toMatchObject({
      manager: "astra",
      claudeProfiles: [realpathSync(primary), realpathSync(secondary)],
    });
    expect(() => loadConfig({ ...first, CHITTI_CLAUDE_FALLBACK_CONFIG_DIR: join(dir, "alias") })).toThrow("distinct");
    expect(() => loadConfig({ ...env, CHITTI_CLAUDE_FALLBACK_CONFIG_DIR: secondary })).toThrow("requires");
    expect(() => loadConfig({ ...env, CHITTI_CLAUDE_CONFIG_DIR: "relative" })).toThrow("absolute");
    expect(() => loadConfig({ ...env, CHITTI_MANAGER: "sol" })).toThrow("CHITTI_MANAGER");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
