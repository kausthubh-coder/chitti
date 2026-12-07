import { expect, test } from "bun:test";
import { appStatuses, executorState, parseToolAddress, serverKey } from "./catalog.logic.ts";

test("catalog apps list their accounts with health, sign-in and token instructions", () => {
  const apps = appStatuses(
    [
      { slug: "gmail", name: "Gmail", kind: "openapi", description: "" },
      { slug: "github-mcp", name: "GitHub", kind: "mcp", description: "" },
      {
        slug: "weather",
        name: "Weather API",
        kind: "mcp",
        description: "",
        displayUrl: "https://mcp.weather.test/mcp",
      },
    ],
    [
      { owner: "org", integration: "gmail", name: "school", identityLabel: "kvnandim@ncsu.edu", lastHealth: null },
      {
        owner: "org",
        integration: "gmail",
        name: "personal",
        identityLabel: "kausthubh2007@gmail.com",
        lastHealth: { status: "healthy" },
      },
      {
        owner: "org",
        integration: "github-mcp",
        name: "kausthubh",
        identityLabel: "kausthubh",
        lastHealth: { status: "expired" },
      },
    ],
    { gmail: 14, "github-mcp": 31, weather: 2 },
    {},
  );
  expect(apps.find((a) => a.key === "gmail")).toEqual({
    key: "gmail",
    name: "Gmail",
    integration: "gmail",
    url: null,
    accounts: [
      {
        name: "personal",
        identity: "kausthubh2007@gmail.com",
        signIn: "oauth",
        health: "working",
        problem: null,
        checkedAt: null,
      },
      {
        name: "school",
        identity: "kvnandim@ncsu.edu",
        signIn: "oauth",
        health: "working",
        problem: null,
        checkedAt: null,
      },
    ],
    tools: 14,
    examples: {},
    featured: true,
    signIn: "oauth",
    tokenPage: null,
    tokenHint: null,
  });
  expect(apps.find((a) => a.key === "github")).toMatchObject({
    integration: "github-mcp",
    tokenHint: "Give it access to the repos bots should use.",
    accounts: [
      {
        name: "kausthubh",
        identity: "kausthubh",
        signIn: "token",
        health: "signin",
        problem: "GitHub stopped accepting the sign-in",
        checkedAt: null,
      },
    ],
  });
  expect(apps.find((a) => a.key === "notion")).toMatchObject({
    integration: null,
    accounts: [],
    url: null,
  });
  expect(apps.at(-1)).toMatchObject({ key: "weather", url: "https://mcp.weather.test/mcp", accounts: [], tools: 2 });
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
  expect(serverKey("https://my-mcp.netlify.app/mcp")).not.toBe("netlify");
  expect(serverKey("https://mcp.cloudflare.com/mcp")).toBe("cf");
  expect(serverKey("https://huggingface.co/mcp")).toBe("huggingface");
  expect(serverKey("http://mcp.acme.dev/mcp")).toBeNull();
  expect(serverKey("not a url")).toBeNull();
});
