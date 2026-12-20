import { expect, test } from "bun:test";
import { appKeyFor, appStatuses, parseToolAddress } from "./catalog.logic.ts";

test("the catalog maps toolkit names to existing app keys and presents account health", () => {
  const apps = appStatuses(
    [
      {
        id: "googledrive_1",
        integration: "googledrive",
        name: "school",
        identityLabel: "a@example.test",
        lastHealth: { status: "active", checkedAt: 100 },
      },
      {
        id: "googledrive_2",
        integration: "googledrive",
        name: "personal",
        identityLabel: null,
        lastHealth: { status: "expired", checkedAt: 200 },
      },
      {
        id: "cloudflare_1",
        integration: "cloudflare",
        name: "main",
        identityLabel: null,
        lastHealth: { status: "failed", checkedAt: 100 },
      },
    ],
    { "drive/school": { health: "failing", at: 200, problem: "Call failed." } },
  );
  expect(apps.find(({ key }) => key === "drive")).toMatchObject({
    name: "Google Drive",
    accounts: [
      { name: "personal", identity: null, health: "signin", checkedAt: 200 },
      { name: "school", identity: "a@example.test", health: "failing", checkedAt: 200, problem: "Call failed." },
    ],
  });
  expect(apps.find(({ key }) => key === "cf")?.accounts[0]).toMatchObject({ health: "failing" });
  expect(apps.find(({ key }) => key === "cal")).toMatchObject({ name: "Google Calendar", accounts: [] });
  expect(apps.some(({ key }) => key === "clerk")).toBe(false);
  expect(appKeyFor("cloudflare")).toBe("cf");
});

test("a tool address names its app, account and toolkit slug", () => {
  const path = "cal/googlecalendar_a-b/GOOGLECALENDAR_LIST_EVENTS";
  expect(parseToolAddress(path)).toEqual({
    integration: "googlecalendar",
    app: "cal",
    account: "googlecalendar_a-b",
    method: "GOOGLECALENDAR_LIST_EVENTS",
    path,
  });
  expect(parseToolAddress("cal/work/GMAIL_FETCH_EMAILS")).toBeNull();
  expect(parseToolAddress("gmail/work/COMPOSIO_PROXY_EXECUTE")).toBeNull();
  expect(parseToolAddress("gmail/work/GMAIL_FETCH_EMAILS/extra")).toBeNull();
});
