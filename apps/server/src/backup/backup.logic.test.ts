import { expect, test } from "bun:test";
import { scriptReadDenials } from "../harness/claude/scriptSandbox.logic.ts";
import { backupName, isBackupName, linkWithin, outdated, staysInside } from "./backup.logic.ts";

test("only plain paths inside the data folder are accepted", () => {
  for (const path of ["events.sqlite", "bots/school/files/a b.pdf", "bots/..notes", "bots/school/.claude"])
    expect(staysInside(path)).toBe(true);
  for (const path of [
    "",
    ".",
    "..",
    "../x",
    "/etc/passwd",
    "bots/../../x",
    "bots/../x",
    "./x",
    "bots//x",
    "x/",
    "a\0b",
  ])
    expect(staysInside(path)).toBe(false);
});

test("a link is kept only when it leads somewhere inside the data folder", () => {
  expect(linkWithin("bots/school/.claude/skills", "../.agents/skills")).toBe("../.agents/skills");
  expect(linkWithin("bots/school/here", ".")).toBe(".");
  expect(linkWithin("bots/school/other", "../school/../inbox/a")).toBe("../inbox/a");
  expect(linkWithin("bots/school/out", "../../../secret")).toBeNull();
  expect(linkWithin("bots/school/out", "/etc/passwd")).toBeNull();
});

test("backup names sort by time", () => {
  const name = backupName(new Date("2026-12-26T03:15:00.120Z"));
  expect(name).toBe("chitti-2026-12-26T03-15-00-120Z");
  expect(isBackupName(name)).toBe(true);
  expect(isBackupName("chitti-notes")).toBe(false);
});

test("the newest backups stay, and one a week for four weeks", () => {
  const day = 24 * 60 * 60_000;
  const monday = Math.floor(Date.parse("2026-12-26") / (7 * day)) * 7 * day;
  const nightly = Array.from({ length: 50 }, (_, ago) => ({ name: `${ago}`, madeAt: monday - ago * day }));
  const removed = new Set(outdated(nightly, 3));
  expect(nightly.filter(({ name }) => !removed.has(name)).map(({ name }) => name)).toEqual(["0", "1", "2", "8", "15"]);
  expect(outdated(nightly.slice(0, 3), 7)).toEqual([]);
});

test("bots' scripts can't read the backups", () => {
  const paths = { chittiHome: "/me/.chitti", secretsDir: "/me/.chitti/secrets", userHome: "/me", loginFolders: [] };
  expect(scriptReadDenials(paths)).toContain("/me/.chitti-backups");
});
