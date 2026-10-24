import { expect, test } from "bun:test";
import { appStatuses } from "./catalog.logic.ts";

test("each catalog app shows whether Executor has it connected, expired or missing", () => {
  const apps = appStatuses(
    [
      { slug: "gmail", name: "Gmail" },
      { slug: "github-mcp", name: "GitHub" },
      { slug: "weather", name: "Weather API" },
    ],
    [
      { integration: "gmail", identityLabel: "kausthubh2007@gmail.com", expiresAt: null },
      { integration: "github-mcp", identityLabel: "kausthubh", expiresAt: 10 },
    ],
    { gmail: 14, "github-mcp": 31, weather: 2 },
    100,
  );
  expect(apps.find((a) => a.key === "gmail")).toEqual({
    key: "gmail",
    name: "Gmail",
    integration: "gmail",
    identity: "kausthubh2007@gmail.com",
    tools: 14,
    examples: {},
    state: "connected",
  });
  expect(apps.find((a) => a.key === "github")).toMatchObject({ integration: "github-mcp", state: "expired" });
  expect(apps.find((a) => a.key === "notion")).toMatchObject({ integration: null, state: "not-connected", tools: 0 });
  expect(apps.at(-1)).toMatchObject({ key: "weather", state: "not-connected", tools: 2 });
});
