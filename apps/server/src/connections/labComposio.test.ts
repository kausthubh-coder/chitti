import { expect, test } from "bun:test";
import { labComposio } from "./labComposio.ts";

test("keeps the lab accounts and returns connection problems for expired and failing accounts", async () => {
  const accounts = labComposio();
  expect(
    (await accounts.connections(["gmail", "googlecalendar", "googledrive", "github", "posthog", "convex"])).map(
      ({ integration, name, lastHealth }) => [integration, name, lastHealth.status],
    ),
  ).toEqual([
    ["gmail", "personal", "active"],
    ["gmail", "work", "active"],
    ["gmail", "school", "expired"],
    ["googlecalendar", "kausthubh", "expired"],
    ["googledrive", "kausthubh", "active"],
    ["github", "main", "active"],
    ["posthog", "main", "failed"],
    ["convex", "main", "active"],
  ]);
  expect(await accounts.call("gmail/school/GMAIL_FETCH_EMAILS", {})).toMatchObject({
    isError: true,
    providerError: { code: "connection_rejected" },
  });
  expect(await accounts.call("posthog/main/POSTHOG_LIST_DASHBOARDS", {})).toMatchObject({
    isError: true,
    providerError: { status: 503 },
  });
});

test("a lab sign-in opens a fake link and becomes active after polling", async () => {
  let now = 0;
  const accounts = labComposio(() => now);
  const added = await accounts.addAccount("cloudflare", "work");
  expect(added.url).toMatch(/^https:\/\/connect\.example\.test\/authorize\/cloudflare_lab-/);
  expect((await accounts.connections(["cloudflare"]))[0]).toMatchObject({
    id: added.id,
    name: "work",
    lastHealth: { status: "initiated" },
  });
  now += 2000;
  expect((await accounts.connections(["cloudflare"]))[0]).toMatchObject({
    id: added.id,
    name: "work",
    lastHealth: { status: "active" },
  });
});

test("removing school leaves personal mail usable", async () => {
  const accounts = labComposio();
  const listed = await accounts.connections(["gmail"]);
  const school = listed.find(({ name }) => name === "school")!;
  await accounts.removeAccount("gmail", school.id);
  expect((await accounts.connections(["gmail"])).map(({ name }) => name)).toEqual(["personal", "work"]);
  expect(await accounts.call("gmail/personal/GMAIL_FETCH_EMAILS", {})).toEqual({
    isError: false,
    structuredResult: { messages: [] },
    text: '{"messages":[]}',
  });
  expect((await accounts.call("gmail/school/GMAIL_FETCH_EMAILS", {})).isError).toBe(true);
});
