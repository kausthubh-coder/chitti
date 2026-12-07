import { expect, test } from "bun:test";
import type { Executor } from "./executor.ts";
import { labExecutor } from "./labExecutor.ts";

const checkedAt = Date.parse("2026-12-07T12:00:00Z");
const cloudflareUrl = "https://mcp.cloudflare.com/mcp";
const callback = "http://localhost:5451/api/connections/callback";

test("Cloudflare starts unregistered and refuses a bad token without saving an account", async () => {
  const executor: Executor = labExecutor(() => checkedAt);
  expect((await executor.integrations()).some(({ slug }) => slug === "cloudflare")).toBe(false);
  await executor.addServer("cloudflare", "Cloudflare", cloudflareUrl, "token");

  const before = await executor.connections();
  expect(await executor.addToken("cloudflare", "main", "fixture-bad")).toHaveProperty("error");
  expect(await executor.connections()).toEqual(before);
  expect(await executor.tools("cloudflare")).toEqual([]);

  expect(await executor.addToken("cloudflare", "main", "fixture-good")).toEqual({ connected: true });
  expect(await executor.connections()).toContainEqual({
    owner: "org",
    integration: "cloudflare",
    name: "main",
    identityLabel: "Lab account",
    lastHealth: { status: "healthy", checkedAt },
  });
});

test("refusing a replacement token preserves the account", async () => {
  const executor: Executor = labExecutor(() => checkedAt);
  const before = await executor.connections();

  expect(await executor.replaceToken("github", "main", "fixture-bad")).toHaveProperty("error");
  expect(await executor.connections()).toEqual(before);
  expect(await executor.replaceToken("github", "main", "fixture-good")).toEqual({ connected: true });
  expect(await executor.checkHealth("github", "main", 0)).toEqual({ status: "healthy", checkedAt });
});

test("following the lab callback reconnects an expired account under the same name", async () => {
  const executor: Executor = labExecutor(() => checkedAt);
  expect(await executor.checkHealth("gmail", "school", 0)).toEqual({
    status: "expired",
    checkedAt: Date.parse("2026-12-06T00:00:00Z"),
  });

  const result = await executor.addAccount("gmail", "school", callback);
  if (!("url" in result)) throw new Error("Expected a lab sign-in URL");
  const url = new URL(result.url);
  expect(`${url.origin}${url.pathname}`).toBe(callback);
  expect(url.searchParams.get("code")).toBe("lab");
  const state = url.searchParams.get("state");
  if (!state) throw new Error("Expected a lab sign-in state");

  expect(await executor.completeAccount(state, "lab")).toEqual({
    integration: "gmail",
    name: "school",
    identity: "k@school.example.edu",
  });
  expect(await executor.checkHealth("gmail", "school", 0)).toEqual({ status: "healthy", checkedAt });
  expect(
    (await executor.connections()).filter(({ integration, name }) => integration === "gmail" && name === "school"),
  ).toEqual([
    {
      owner: "org",
      integration: "gmail",
      name: "school",
      identityLabel: "k@school.example.edu",
      lastHealth: { status: "healthy", checkedAt },
    },
  ]);
  expect(await executor.completeAccount(state, "lab")).toHaveProperty("error");
});

test("removing the school account removes its tools and keeps the personal account", async () => {
  const executor: Executor = labExecutor();
  const before = await executor.tools("gmail");
  expect(before.map(({ address }) => address)).toContain("tools.gmail.org.school.gmail.users.messages.list");
  const personal = before.filter(({ address }) => address.startsWith("tools.gmail.org.personal."));
  expect(personal.map(({ address }) => address)).toContain("tools.gmail.org.personal.gmail.users.messages.list");

  await executor.removeAccount("gmail", "school");

  expect(
    (await executor.connections()).filter(({ integration }) => integration === "gmail").map(({ name }) => name),
  ).toEqual(["personal"]);
  expect(await executor.tools("gmail")).toEqual(personal);
});

test("calling a tool surfaces the provider error for expired and failing accounts", async () => {
  const executor: Executor = labExecutor();
  expect(await executor.checkHealth("posthog", "main", 0)).toEqual({
    status: "degraded",
    checkedAt: Date.parse("2026-12-07T00:00:00Z"),
    httpStatus: 503,
  });
  expect(await executor.call("gmail.org.school.gmail.users.messages.list", {})).toMatchObject({
    status: "completed",
    executionId: null,
    isError: true,
    providerError: { code: "oauth_reauth_required" },
  });
  expect(await executor.call("posthog.org.main.list_dashboards", {})).toMatchObject({
    status: "completed",
    executionId: null,
    isError: true,
    providerError: { status: 503 },
  });
  expect(await executor.call("gmail.org.personal.gmail.users.messages.list", {})).toMatchObject({
    status: "completed",
    executionId: null,
    isError: false,
  });
});

test("probing HTTPS servers distinguishes OAuth from bearer tokens", async () => {
  const executor: Executor = labExecutor();
  expect(await executor.probe(cloudflareUrl)).toHaveProperty(
    "registrationEndpoint",
    "https://mcp.cloudflare.com/register",
  );
  expect(await executor.probeServer(cloudflareUrl)).toEqual({ name: "Cloudflare", signIn: "oauth" });
  expect(await executor.probe("https://mcp.token.example/mcp")).toBeNull();
  expect(await executor.probeServer("https://mcp.token.example/mcp")).toEqual({ name: "Token", signIn: "token" });
  expect(await executor.probeServer("http://mcp.cloudflare.com/mcp")).toBeNull();
});

test("removing a server drops its integration, accounts, and tools", async () => {
  const executor: Executor = labExecutor();
  await executor.removeServer("convex");

  expect((await executor.integrations()).map(({ slug }) => slug)).toEqual([
    "gmail",
    "googlecalendar",
    "googledrive",
    "github",
    "posthog",
  ]);
  expect((await executor.connections()).filter(({ integration }) => integration === "convex")).toEqual([]);
  expect(await executor.tools("convex")).toEqual([]);
});
