import { expect, test } from "bun:test";
import { appStatuses, canUse, executorState, parseToolAddress } from "./catalog.logic.ts";

test("each catalog app lists its accounts and whether they're connected, expired or missing", () => {
  const apps = appStatuses(
    [
      { slug: "gmail", name: "Gmail" },
      { slug: "github-mcp", name: "GitHub" },
      { slug: "weather", name: "Weather API" },
    ],
    [
      { integration: "gmail", name: "school", identityLabel: "kvnandim@ncsu.edu", expiresAt: null },
      { integration: "gmail", name: "personal", identityLabel: "kausthubh2007@gmail.com", expiresAt: null },
      { integration: "github-mcp", name: "kausthubh", identityLabel: "kausthubh", expiresAt: 10 },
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

test("access to an app covers all its accounts; access to one account covers only that one", () => {
  expect(canUse(["gmail"], "gmail", "school")).toBe(true);
  expect(canUse(["gmail/school"], "gmail", "school")).toBe(true);
  expect(canUse(["gmail/school"], "gmail", "personal")).toBe(false);
  expect(canUse(["drive"], "gmail", "school")).toBe(false);
});

test("the state Google returns is unwrapped to the session state Executor stored", () => {
  const wrapped = Buffer.from(JSON.stringify({ state: "s-123", orgSlug: "default" })).toString("base64url");
  expect(executorState(wrapped)).toBe("s-123");
  expect(executorState("plain-state")).toBe("plain-state");
});
