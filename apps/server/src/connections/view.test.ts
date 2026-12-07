import { expect, test } from "bun:test";
import { openEventLog } from "../events/eventLog.ts";
import type { Connection, Executor, Integration, ServerSignIn } from "./executor.ts";
import { addAccount, addServer, connectionsView } from "./view.ts";

const ORIGIN = "https://chitti.example";
const CALLBACK = `${ORIGIN}/api/connections/callback`;

function setup(probes: Record<string, ServerSignIn> = {}, connections: Connection[] = []) {
  const calls: unknown[][] = [];
  const log = openEventLog(":memory:");
  const integrations: Integration[] = [{ slug: "gmail", name: "Gmail", description: "", kind: "openapi" }];
  const executor: Executor = {
    consoleUrl: null,
    integrations: async () => integrations,
    connections: async () => connections,
    tools: async () => [],
    call: async () => ({ status: "completed", text: "", isError: false, executionId: null }),
    probe: async () => null,
    probeServer: async (url) => {
      calls.push(["probe", url]);
      return probes[url] ?? null;
    },
    removeAccount: async () => {},
    removeServer: async () => {},
    checkHealth: async (...args) => {
      calls.push(["checkHealth", ...args]);
      return { status: "unknown" };
    },
    replaceToken: async () => ({ error: "Unexpected reconnect" }),
    addServer: async (slug, name, url, auth) => {
      calls.push(["addServer", slug, name, url, auth]);
      integrations.push({ slug, name, description: "", kind: "mcp", displayUrl: url });
    },
    addAccount: async (integration, name, redirectUri) => {
      calls.push(["addAccount", integration, name, redirectUri]);
      return { url: `https://signin.example/${integration}` };
    },
    addToken: async (integration, name, token) => {
      calls.push(["addToken", integration, name, token]);
      return { connected: true };
    },
    completeAccount: async () => ({ error: "not in tests" }),
    resume: async () => ({ status: "completed", text: "", isError: false, executionId: null }),
  };
  const chitti = {
    executor,
    log,
    logins: null,
    kriyanAuth: null,
    githubTokens: {
      save: async () => {},
      remove: () => {},
      read: async () => null,
    },
    githubIdentity: async () => null,
    dispatch: () => {
      throw new Error("Unexpected command");
    },
  };
  return { chitti, calls, log };
}

test("Connect on an app Executor doesn't have yet adds its MCP server, then opens the app's own sign-in", async () => {
  const { chitti, calls } = setup();
  expect(await addAccount(chitti, { app: "vercel", name: "main" }, ORIGIN)).toEqual({
    url: "https://signin.example/vercel",
  });
  expect(calls).toEqual([
    ["addServer", "vercel", "Vercel", "https://mcp.vercel.com", "oauth"],
    ["addAccount", "vercel", "main", CALLBACK],
  ]);
  expect((await connectionsView(chitti)).apps.find((a) => a.key === "vercel")).toMatchObject({
    integration: "vercel",
    signIn: "oauth",
    featured: true,
  });
});

test("GitHub connects with a pasted token and never adds the server without one", async () => {
  const { chitti, calls } = setup();
  const github = (await connectionsView(chitti)).apps.find((a) => a.key === "github");
  expect(github).toMatchObject({
    signIn: "token",
    tokenPage: "https://github.com/settings/personal-access-tokens/new",
  });
  expect(await addAccount(chitti, { app: "github", name: "main" }, ORIGIN)).toEqual({
    error: "Paste a GitHub token to connect it.",
  });
  expect(calls).toEqual([]);
  expect(await addAccount(chitti, { app: "github", name: "main", token: "tok" }, ORIGIN)).toEqual({
    connected: true,
  });
  expect(calls).toEqual([
    ["addServer", "github", "GitHub", "https://api.githubcopilot.com/mcp/", "token"],
    ["addToken", "github", "main", "tok"],
  ]);
});

test("a pasted MCP address connects when the server lets Chitti register itself, and is refused when it doesn't", async () => {
  const { chitti, calls } = setup({
    "https://mcp.acme.dev/mcp": { name: "Acme", signIn: "oauth" },
    "https://mcp.closed.dev/mcp": { name: "Closed", signIn: "token" },
  });
  expect(await addServer(chitti, { url: "https://mcp.acme.dev/mcp", auth: "oauth" }, ORIGIN)).toEqual({
    url: "https://signin.example/acme",
  });
  expect(await addServer(chitti, { url: "https://mcp.closed.dev/mcp", auth: "oauth" }, ORIGIN)).toEqual({
    error: "That server doesn't let apps sign in on their own. Add it with a token.",
  });
  expect(await addServer(chitti, { url: "https://mcp.stripe.com", auth: "oauth" }, ORIGIN)).toEqual({
    url: "https://signin.example/stripe",
  });
  expect(calls).toEqual([
    ["probe", "https://mcp.acme.dev/mcp"],
    ["addServer", "acme", "Acme", "https://mcp.acme.dev/mcp", "oauth"],
    ["addAccount", "acme", "main", CALLBACK],
    ["probe", "https://mcp.closed.dev/mcp"],
    ["addServer", "stripe", "Stripe", "https://mcp.stripe.com", "oauth"],
    ["addAccount", "stripe", "main", CALLBACK],
  ]);
  expect(await addServer(chitti, { url: "http://mcp.acme.dev/mcp", auth: "oauth" }, ORIGIN)).toEqual({
    error: "Paste the server's https address, like https://mcp.example.com/mcp.",
  });
});

test("a health event appears immediately while Connections reuses its Executor checks", async () => {
  const { chitti, calls, log } = setup({}, [
    { owner: "org", name: "school", integration: "gmail", identityLabel: "student@example.test", lastHealth: null },
  ]);
  const accounts = async () => (await connectionsView(chitti)).apps.find((app) => app.key === "gmail")?.accounts;
  const account = { name: "school", identity: "student@example.test", signIn: "oauth" } as const;
  try {
    expect(await accounts()).toEqual([{ ...account, health: "working", problem: null, checkedAt: null }]);
    const at = Date.parse("2026-12-06T17:00:00Z");
    const problem = "Gmail stopped accepting the sign-in on Dec 6";
    log.append({ type: "account.health", app: "gmail", account: "school", record: { health: "signin", problem, at } });
    expect(await accounts()).toEqual([{ ...account, health: "signin", problem, checkedAt: at }]);
    expect(calls).toEqual([["checkHealth", "gmail", "school", 6 * 3600_000]]);
  } finally {
    log.close();
  }
});
