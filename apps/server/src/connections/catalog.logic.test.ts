import { expect, test } from "bun:test";
import { appStatuses, executorState, parseToolAddress, serverKey } from "./catalog.logic.ts";

test("each catalog app lists its accounts, and only Executor's health check marks one as needing a new sign-in", () => {
  const apps = appStatuses(
    [
      { slug: "gmail", name: "Gmail" },
      { slug: "github-mcp", name: "GitHub" },
      { slug: "weather", name: "Weather API" },
    ],
    [
      { integration: "gmail", name: "school", identityLabel: "kvnandim@ncsu.edu", lastHealth: null },
      {
        integration: "gmail",
        name: "personal",
        identityLabel: "kausthubh2007@gmail.com",
        lastHealth: { status: "healthy" },
      },
      { integration: "github-mcp", name: "kausthubh", identityLabel: "kausthubh", lastHealth: { status: "expired" } },
    ],
    { gmail: 14, "github-mcp": 31, weather: 2 },
    100,
  );
  expect(apps.find((a) => a.key === "gmail")).toEqual({
    key: "gmail",
    name: "Gmail",
    integration: "gmail",
    accounts: [
      { name: "personal", identity: "kausthubh2007@gmail.com", state: "connected" },
      { name: "school", identity: "kvnandim@ncsu.edu", state: "connected" },
    ],
    tools: 14,
    examples: {},
    state: "connected",
    featured: true,
    signIn: "oauth",
    tokenPage: null,
  });
  expect(apps.find((a) => a.key === "github")).toMatchObject({ integration: "github-mcp", state: "expired" });
  expect(apps.find((a) => a.key === "notion")).toMatchObject({
    integration: null,
    accounts: [],
    state: "not-connected",
  });
  expect(apps.at(-1)).toMatchObject({ key: "weather", state: "not-connected", tools: 2 });
});

test("a tool address names its app, account and method", () => {
  expect(parseToolAddress("tools.gmail.org.school.gmail.users.messages.list")).toEqual({
    integration: "gmail",
    app: "gmail",
    account: "school",
    method: "gmail.users.messages.list",
    path: "gmail.org.school.gmail.users.messages.list",
  });
  expect(parseToolAddress("tools.calendar.org.personal.calendar.events.list")).toMatchObject({
    app: "cal",
    account: "personal",
  });
  expect(parseToolAddress("gmail.users.messages.list")).toBeNull();
});

test("the state Google returns is unwrapped to the session state Executor stored", () => {
  const wrapped = Buffer.from(JSON.stringify({ state: "s-123", orgSlug: "default" })).toString("base64url");
  expect(executorState(wrapped)).toBe("s-123");
  expect(executorState("plain-state")).toBe("plain-state");
});

test("a pasted server address is named after its site, and a listed app's address finds that app", () => {
  expect(serverKey("https://mcp.acme.dev/mcp")).toBe("acme");
  expect(serverKey("https://netlify-mcp.netlify.app/mcp")).toBe("netlify");
  expect(serverKey("https://mcp.cloudflare.com/mcp")).toBe("cf");
  expect(serverKey("https://huggingface.co/mcp")).toBe("huggingface");
  expect(serverKey("http://mcp.acme.dev/mcp")).toBeNull();
  expect(serverKey("not a url")).toBeNull();
});
