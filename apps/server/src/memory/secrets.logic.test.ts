import { expect, test } from "bun:test";
import { secretLine } from "./secrets.logic.ts";

test("a shared page is stopped by a secret next to its label or shaped like one", () => {
  for (const text of [
    "Wifi password: tulip",
    "Door code\n4821",
    "Backup codes\t88213 99120",
    "Card number 4242 4242 4242 4242",
    "https://me:hunter2@example.com/",
    "ghp_abcdefghijklmnopqrstuvwx",
    "api_key = abc",
  ])
    expect(secretLine(text)).not.toBeNull();
});

test("ordinary page words, numbers and ids don't stop it", () => {
  for (const text of [
    "Bosch\tSoftware Engineering\tNeeds you\nReq 412233\n$120,000 a year",
    "Reset your password on their site\nCisco",
    "Jan 6, 2:00 PM\n14\nApplied",
    "https://jobs.example.com/apply?id=99182",
  ])
    expect(secretLine(text)).toBeNull();
});
