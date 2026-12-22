import { expect, test } from "bun:test";
import { siteOf } from "./approvals.logic.ts";

test("a site is a web origin or a Mac app's bundle ID, never a full address or credentials", () => {
  expect(siteOf("https://boards.greenhouse.io/acme/jobs/123?gh_src=x")).toBe("https://boards.greenhouse.io");
  expect(siteOf(" http://127.0.0.1:5173/form ")).toBe("http://127.0.0.1:5173");
  expect(siteOf("com.apple.mail")).toBe("com.apple.mail");
  expect(siteOf("https://me:pw@example.com")).toBeNull();
  expect(siteOf("the job board")).toBeNull();
});
