import { expect, test } from "bun:test";
import { rank } from "./palette.logic.ts";

const entries = [
  {
    key: "infra-card",
    label: "Approve: Pay $12.20 to renew kausthubh.dev?",
    meta: "infra",
    haystack: "infra approve pay $12.20 renew kausthubh.dev",
  },
  { key: "errands", label: "errands", meta: "Booked Tue Oct 28", haystack: "errands books appointments dentist" },
  { key: "inbox", label: "inbox", meta: "Unsubscribe from which?", haystack: "inbox gmail tidy unsubscribe" },
];

test("search matches every word, best label match first", () => {
  expect(rank(entries, "pay").map((e) => e.key)).toEqual(["infra-card"]);
  expect(rank(entries, "in").map((e) => e.key)).toEqual(["inbox", "infra-card"]);
  expect(rank(entries, "dentist errands").map((e) => e.key)).toEqual(["errands"]);
  expect(rank(entries, "")).toHaveLength(3);
});
