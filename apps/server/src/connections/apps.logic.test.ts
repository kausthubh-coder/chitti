import { expect, test } from "bun:test";
import { appName } from "@chitti/core/brands";
import { emptyState } from "@chitti/core/state.logic";
import { appStatuses, parseToolAddress, toolkitFor, usedToolkits } from "./apps.logic.ts";

test("connected toolkits show under their app keys with names, labels and health", () => {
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
    {
      accountHealth: { "drive/school": { health: "failing", at: 200, problem: "Call failed." } },
      accountLabels: { "drive/personal": "Home" },
    },
    { nameOf: appName, aboutOf: (key) => (key === "drive" ? "Find files" : null) },
  );
  expect(apps.find(({ key }) => key === "drive")).toMatchObject({
    name: "Drive",
    about: "Find files",
    accounts: [
      { name: "personal", label: "Home", identity: null, health: "signin", checkedAt: 200 },
      {
        name: "school",
        label: "school",
        identity: "a@example.test",
        health: "failing",
        checkedAt: 200,
        problem: "Call failed.",
      },
    ],
  });
  expect(apps.find(({ key }) => key === "cf")?.accounts[0]).toMatchObject({ health: "failing" });
  expect(apps.map(({ key }) => key)).toEqual(["cf", "drive"]);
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

test("any app's tools have an address, under its one key, and a custom server's keep their own names", () => {
  expect(parseToolAddress("spotify/main/SPOTIFY_GET_PLAYLIST")).toMatchObject({ integration: "spotify" });
  expect(parseToolAddress("calcom/main/CAL_GET_BOOKINGS")).toMatchObject({ integration: "cal" });
  expect(parseToolAddress("googledrive/main/GOOGLEDRIVE_LIST_FILES")).toBeNull();
  expect(parseToolAddress("mcp.notes/main/notes/search")).toMatchObject({
    app: "mcp.notes",
    integration: "mcp.notes",
    method: "notes/search",
  });
  expect(parseToolAddress("mcp.notes/other/search")).toBeNull();
  expect(toolkitFor("phone.messages")).toBeNull();
});

test("the toolkits to ask about come from saved accounts and what bots were given", () => {
  const state = emptyState();
  state.accountHealth["cal/school"] = { health: "working", at: 1, problem: null };
  expect(usedToolkits(state)).toEqual(["googlecalendar"]);
});
