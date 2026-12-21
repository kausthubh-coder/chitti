import { expect, test } from "bun:test";
import type { ApprovalGrant } from "@chitti/core/protocol";
import { grantFor, grantSite } from "./approvals.logic.ts";

const grant = (site: string, action: ApprovalGrant["action"]): ApprovalGrant => ({
  id: crypto.randomUUID(),
  site,
  action,
  grantedAt: 1,
  cardId: null,
});

test("a site is a web origin or a Mac app's bundle ID, never a full address or credentials", () => {
  expect(grantSite("https://boards.greenhouse.io/acme/jobs/123?gh_src=x")).toBe("https://boards.greenhouse.io");
  expect(grantSite(" http://127.0.0.1:5173/form ")).toBe("http://127.0.0.1:5173");
  expect(grantSite("com.apple.mail")).toBe("com.apple.mail");
  expect(grantSite("https://me:pw@example.com")).toBeNull();
  expect(grantSite("the job board")).toBeNull();
});

test("a saved approval covers its own site and action in a chat he started, and never a payment", () => {
  const grants = [grant("https://jobs.lever.co", "submit"), grant("https://mail.google.com", "send")];
  const chat = { type: "chat" } as const;
  expect(grantFor(grants, "https://jobs.lever.co", "submit", chat)).toBe(grants[0]);
  expect(grantFor(grants, "https://jobs.lever.co", "send", chat)).toBeUndefined();
  expect(grantFor(grants, "https://boards.greenhouse.io", "submit", chat)).toBeUndefined();
  expect(grantFor([grant("https://shop.example", "other")], "https://shop.example", "pay", chat)).toBeUndefined();
  expect(
    grantFor(grants, "https://jobs.lever.co", "submit", { type: "signal", kind: "gmail", signalId: "s" }),
  ).toBeUndefined();
  expect(grantFor(grants, "https://jobs.lever.co", "submit", { type: "routine", routineId: "r" })).toBeUndefined();
  expect(
    grantFor([grant("https://jobs.lever.co", "use")], "https://jobs.lever.co", "other", chat),
  ).toBeUndefined();
});
