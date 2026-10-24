import { expect, test } from "bun:test";
import { leftHost, type PageNow } from "./leaving.logic.ts";

const page = (id: string, host: string | null, path = "/", text = ""): PageNow => ({
  id,
  host,
  path,
  text: async () => text,
});
const watched = new Set(["tab"]);

test("other tabs opening school sites never count as the sign-in being done", async () => {
  const pages = [
    page("tab", "api-367267e6.duosecurity.com", "/prompt/X", "Check for a Duo Push. Sent to Android"),
    page("new-1", "wolfware.ncsu.edu"),
    page("new-2", "portalsp.acs.ncsu.edu"),
  ];
  expect(await leftHost(watched, "duosecurity.com", pages)).toBe(false);
});

test("the watched tab showing success, or moving on to the site, means he finished", async () => {
  expect(
    await leftHost(watched, "duosecurity.com", [
      page("tab", "api-1.duosecurity.com", "/prompt/X", "Is this your device?"),
    ]),
  ).toBe("done");
  expect(
    await leftHost(watched, "duosecurity.com", [page("tab", "moodle-courses2527.wolfware.ncsu.edu", "/my/")]),
  ).toBe("done");
  expect(
    await leftHost(watched, "accounts.google.com", [page("tab", "aware-glowworm-503.accounts.dev", "/oauth-consent")]),
  ).toBe("done");
});

test("the watched tab bouncing back to a sign-in page means it ended without him", async () => {
  expect(
    await leftHost(watched, "accounts.google.com", [
      page("tab", "aware-glowworm-503.accounts.dev", "/sign-in", "Sign in to kriyan. Continue with Google"),
    ]),
  ).toBe("back");
});

test("a closed tab or an empty tab list keeps the card waiting", async () => {
  expect(await leftHost(watched, "duosecurity.com", [page("other", "wolfware.ncsu.edu")])).toBe(false);
  expect(await leftHost(watched, "duosecurity.com", [])).toBe(false);
});
