import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unreadThrough } from "@chitti/core/notices.logic";
import type { Bot, EventBody } from "@chitti/core/protocol";
import { sessionRecord } from "../apps/server/src/bots/record.logic.ts";
import { openEventLog } from "../apps/server/src/events/eventLog.ts";
import { apply, pick, undo } from "./import-memory.ts";

const now = Date.UTC(2026, 11, 21, 12);
const bot = (id: string): Omit<Bot, "job"> & { about: string } => ({
  id,
  color: "blue",
  blob: 0,
  about: "Finds internships",
  task: "",
  apps: [],
  skills: [],
  createdAt: now,
});
const fact = (id: string, scope: string, text: string, source: string, until?: number) => ({
  type: "fact.added" as const,
  fact: { id, scope, text, source, at: now - 86_400_000, ...(until ? { until } : {}) },
});

function home() {
  const dir = mkdtempSync(join(tmpdir(), "chitti-import-"));
  const log = openEventLog(join(dir, "events.sqlite"));
  log.append(
    { type: "bot.created", bot: bot("jobs") } as unknown as EventBody,
    fact("aaaaaaaa1", "jobs", "He wants 3.0 matches or better.", "you said it in chat"),
    fact("bbbbbbbb2", "team", "Sign school emails with just Rowan.", "he said it"),
    fact("cccccccc3", "jobs", "The portal is slow on Mondays.", "learned from chat"),
    fact("dddddddd4", "jobs", "The browser can't upload files.", "you said it in chat"),
    fact("eeeeeeee5", "jobs", "The fair is on Friday.", "you said it", now - 1000),
    fact("ffffffff6", "gone", "He likes trains.", "you said it"),
  );
  log.close();
  mkdirSync(join(dir, "bots", "jobs"), { recursive: true });
  const agents = join(dir, "bots", "jobs", "AGENTS.md");
  writeFileSync(
    agents,
    '# jobs\n\nChitti writes everything above "## Your own notes".\n\n## Your own notes\n\n- queue.tsv is the queue.\n',
  );
  utimesSync(agents, 1_797_000_000, 1_797_000_000);
  return dir;
}

test("the import offers only current facts in his words for bots that exist, and leaves tool limits out", () => {
  expect(pick(home(), now).memory.map(({ scope, text }) => [scope, text])).toEqual([
    ["team", "Sign school emails with just Rowan."],
    ["jobs", "He wants 3.0 matches or better."],
  ]);
});

test("the reviewed picks become memory, the bot's old notes move to a file, and every old fact stays in the log", () => {
  const dir = home();
  const picks = pick(dir, now);
  const files = { jobs: { ".agents/skills/applying/SKILL.md": "Check the tracker first.\n" } };
  expect(apply(dir, { ...picks, instructions: { jobs: "Apply early." }, files })).toEqual({ team: 1, jobs: 1 });
  const notes = join(dir, "bots", "jobs", "notes", "old-notes.md");
  expect(readFileSync(notes, "utf8")).toBe("- queue.tsv is the queue.\n");
  expect(statSync(notes).mtimeMs).toBe(1_797_000_000_000);
  expect(readFileSync(join(dir, "bots/jobs/.agents/skills/applying/SKILL.md"), "utf8")).toBe(
    "Check the tracker first.\n",
  );

  const log = openEventLog(join(dir, "events.sqlite"));
  expect(log.state().memory.jobs).toEqual([
    { id: "aaaaaaaa", text: "He wants 3.0 matches or better.", at: now - 86_400_000, source: "he said" },
  ]);
  expect(log.state().bots.jobs!.bot.job).toBe("Finds internships\n\nApply early.");
  expect(log.eventsOfType(["fact.added"])).toHaveLength(6);
  log.close();
  expect(() => apply(dir, picks)).toThrow("These bots already have the new memory.");
});

test("nothing is written when one pick breaks a memory rule", () => {
  const dir = home();
  const picks = pick(dir, now);
  const bad = { ...picks.memory[0]!, text: "The browser can't upload files." };
  expect(() => apply(dir, { memory: [picks.memory[1], bad] })).toThrow("What a tool or connection can't do changes.");
  const log = openEventLog(join(dir, "events.sqlite"));
  expect(log.state().memory).toEqual({});
  log.close();
});

test("a job over the limit stops the import before anything changes", () => {
  const dir = home();
  const instructions = { jobs: "x".repeat(8_000) };
  expect(() => apply(dir, { ...pick(dir, now), instructions })).toThrow(
    "The job for jobs would be 19 characters too long.",
  );
  expect(existsSync(join(dir, "bots/jobs/AGENTS.md"))).toBe(true);
  const log = openEventLog(join(dir, "events.sqlite"));
  expect(log.state().memory).toEqual({});
  expect(log.state().bots.jobs!.bot.job).toBeUndefined();
  log.close();
});

test("undo takes back the facts, the jobs and the files", () => {
  const dir = home();
  const files = { jobs: { "notes/extra.md": "Extra.\n" } };
  apply(dir, { ...pick(dir, now), instructions: { jobs: "Apply early." }, files });
  expect(undo(dir)).toBe(2);
  expect(existsSync(join(dir, "bots/jobs/notes/old-notes.md"))).toBe(false);
  expect(existsSync(join(dir, "bots/jobs/notes/extra.md"))).toBe(false);
  const log = openEventLog(join(dir, "events.sqlite"));
  expect(Object.values(log.state().memory).flat()).toEqual([]);
  expect(log.state().bots.jobs!.bot.job).toBe("Finds internships");
  log.close();
  expect(apply(dir, pick(dir, now))).toEqual({ team: 1, jobs: 1 });
});

test("a job he changed since the move is never written over", () => {
  const dir = home();
  const picks = pick(dir, now);
  const log = openEventLog(join(dir, "events.sqlite"));
  log.append({ type: "bot.updated", botId: "jobs", patch: { job: "Only trains." } });
  log.close();
  expect(() => apply(dir, { ...picks, instructions: { jobs: "Apply early." } })).toThrow("He changed jobs's job");
});

test("every bot starts a fresh conversation, and its old chat and sessions stay in the log", () => {
  const dir = home();
  const before = openEventLog(join(dir, "events.sqlite"));
  before.append(
    {
      type: "item.added",
      item: { kind: "user", id: "m1", botId: "jobs", at: now - 5000, text: "Upload my résumé", replyTo: null },
    } as unknown as EventBody,
    { type: "session.started", botId: "jobs", harness: "claude", session: "old-session", reason: "first" },
  );
  expect(before.state().bots.jobs!.sessions.claude?.session).toBe("old-session");
  before.close();

  apply(dir, pick(dir, now));

  const log = openEventLog(join(dir, "events.sqlite"));
  const jobs = log.state().bots.jobs!;
  expect(jobs.sessions).toEqual({});
  expect(jobs.resetAt).toBeGreaterThan(now - 5000);
  expect(jobs.items.map((item) => item.id)).toContain("m1");
  expect(sessionRecord({ state: log.state(), botId: "jobs" })).toBe("");
  expect(unreadThrough(log.state(), jobs)).toBeNull();
  log.close();
});

test("his rules move in with the memory, and undo takes them back", () => {
  const dir = home();
  const rule = {
    says: "does",
    botId: "jobs",
    kinds: ["submit"],
    where: { type: "domain", domain: "linkedin.com" },
  } as const;
  const picks = pick(dir, now);
  expect(() => apply(dir, { ...picks, rules: [{ ...rule, botId: "gone" }] })).toThrow("There's no bot gone.");
  expect(() => apply(dir, { ...picks, rules: [{ ...rule, kinds: ["pay"] }] })).toThrow();
  apply(dir, { ...picks, rules: [rule] });
  const log = openEventLog(join(dir, "events.sqlite"));
  const saved = Object.values(log.state().rules);
  expect(saved).toEqual([{ ...rule, kinds: ["submit"], id: saved[0]!.id, savedAt: saved[0]!.savedAt }]);
  log.close();
  undo(dir);
  const after = openEventLog(join(dir, "events.sqlite"));
  expect(after.state().rules).toEqual({});
  after.close();
});

test("a corrected file takes the old one's place, and undo puts the old one back", () => {
  const dir = home();
  const file = join(dir, "bots/jobs/files/notes.md");
  mkdirSync(join(dir, "bots/jobs/files"));
  writeFileSync(file, "Ask him to press Submit.\n");
  apply(dir, { ...pick(dir, now), files: { jobs: { "files/notes.md": "Greenhouse has two Attach buttons.\n" } } });
  expect(readFileSync(file, "utf8")).toBe("Greenhouse has two Attach buttons.\n");
  expect(readFileSync(join(dir, "bots/jobs/notes/old/files/notes.md"), "utf8")).toBe("Ask him to press Submit.\n");
  undo(dir);
  expect(readFileSync(file, "utf8")).toBe("Ask him to press Submit.\n");
});
