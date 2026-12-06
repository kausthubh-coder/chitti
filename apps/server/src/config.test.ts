import { expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "./config.ts";

const access = {
  CHITTI_ACCESS_TEAM: "test-team",
  CHITTI_ACCESS_AUD: "test-audience",
  CHITTI_ACCESS_EMAILS: "Test@Example.com, other@example.com",
  CHITTI_PUBLIC_HOST: "chitti.example.com",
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
  expect(() => loadConfig({ ...env, ...access, CHITTI_PUBLIC_HOST: "https://chitti.example.com" })).toThrow(
    "must be a DNS hostname",
  );
  expect(() => loadConfig({ ...env, ...access, CHITTI_TRUST_LOCAL: "1" })).toThrow(
    "cannot be used with Cloudflare Access",
  );
  expect(() => loadConfig({ ...env, ...access, HOST: "0.0.0.0" })).toThrow("requires HOST=127.0.0.1");
});

test("production port or data directory locks Access unless the override is exactly 1", () => {
  for (const production of [
    { PORT: "4870", CHITTI_HOME: "/tmp/chitti-dev" },
    { PORT: "5000", CHITTI_HOME: join(homedir(), ".chitti") },
  ]) {
    expect(loadConfig(production).access).toBeNull();
    expect(() => loadConfig({ ...production, ...access })).toThrow(
      /bots can sign in.*email one-time PIN.*device login/,
    );
    expect(() => loadConfig({ ...production, ...access, CHITTI_ACCESS_ALLOW_PRODUCTION: "true" })).toThrow(
      "Cloudflare Access is locked in production",
    );
    expect(loadConfig({ ...production, ...access, CHITTI_ACCESS_ALLOW_PRODUCTION: "1" }).access?.publicHost).toBe(
      "chitti.example.com",
    );
  }
});
