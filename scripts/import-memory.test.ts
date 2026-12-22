import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot } from "@chitti/core/protocol";
import { openEventLog } from "../apps/server/src/events/eventLog.ts";
import { apply, pick, undo } from "./import-memory.ts";

const now = Date.UTC(2026, 11, 21, 12);
const bot = (id: string): Bot => ({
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
    { type: "bot.created", bot: bot("jobs") },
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
  expect(apply(dir, { ...picks, instructions: { jobs: "Find internships." }, files })).toEqual({ team: 1, jobs: 1 });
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
  expect(log.state().bots.jobs!.bot.instructions).toBe("Find internships.");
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

test("undo takes back the facts, instructions and files, and puts AGENTS.md back", () => {
  const dir = home();
  const agents = join(dir, "bots", "jobs", "AGENTS.md");
  const original = readFileSync(agents, "utf8");
  const files = { jobs: { "notes/extra.md": "Extra.\n" } };
  apply(dir, { ...pick(dir, now), instructions: { jobs: "Find internships." }, files });
  writeFileSync(agents, "# jobs, rewritten by Chitti\n");
  expect(undo(dir)).toBe(2);
  expect(readFileSync(agents, "utf8")).toBe(original);
  expect(existsSync(join(dir, "bots/jobs/notes/old-notes.md"))).toBe(false);
  expect(existsSync(join(dir, "bots/jobs/notes/extra.md"))).toBe(false);
  const log = openEventLog(join(dir, "events.sqlite"));
  expect(Object.values(log.state().memory).flat()).toEqual([]);
  expect(log.state().bots.jobs!.bot.instructions).toBe("");
  log.close();
  expect(apply(dir, pick(dir, now))).toEqual({ team: 1, jobs: 1 });
});
