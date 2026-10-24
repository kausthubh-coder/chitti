import { expect, test } from "bun:test";
import { leftHost, type PageNow } from "./leaving.logic.ts";

const page = (id: string, host: string | null, text = ""): PageNow => ({ id, host, text: async () => text });
const watched = new Set(["duo-tab"]);

test("other tabs opening school sites never count as Duo being done", async () => {
  const pages = [
    page("duo-tab", "api-367267e6.duosecurity.com", "Check for a Duo Push. Sent to Android"),
    page("new-1", "wolfware.ncsu.edu"),
    page("new-2", "portalsp.acs.ncsu.edu"),
  ];
  expect(await leftHost(watched, "duosecurity.com", pages)).toBe(false);
});

test("the watched Duo tab showing success, or moving on to the site, means he approved", async () => {
  expect(
    await leftHost(watched, "duosecurity.com", [page("duo-tab", "api-1.duosecurity.com", "Is this your device?")]),
  ).toBe(true);
  expect(await leftHost(watched, "duosecurity.com", [page("duo-tab", "moodle-courses2527.wolfware.ncsu.edu")])).toBe(
    true,
  );
});

test("a closed Duo tab or an empty tab list keeps the card waiting", async () => {
  expect(await leftHost(watched, "duosecurity.com", [page("other", "wolfware.ncsu.edu")])).toBe(false);
  expect(await leftHost(watched, "duosecurity.com", [])).toBe(false);
});
