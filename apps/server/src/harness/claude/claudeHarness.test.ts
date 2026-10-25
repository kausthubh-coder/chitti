import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureBotFolder } from "../../bots/folders.ts";
import { botSkills } from "./claudeHarness.ts";

const bot = {
  id: "school",
  color: "blue" as const,
  blob: 0,
  about: "Handles Moodle.",
  task: "",
  apps: [],
  skills: ["unslop"],
  createdAt: 0,
};

test("a bot's Claude session lists only the skills in its own folder: its own and the shared ones chosen for it", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-claude-skills-"));
  const shared = join(home, "shared");
  for (const name of ["unslop", "critly"]) {
    mkdirSync(join(shared, name), { recursive: true });
    writeFileSync(join(shared, name, "SKILL.md"), `# ${name}`);
  }
  const dir = ensureBotFolder(home, bot, shared);
  expect(botSkills(dir)).toEqual(["unslop"]);

  mkdirSync(join(dir, ".agents", "skills", "moodle-grades"));
  writeFileSync(join(dir, ".agents", "skills", "moodle-grades", "SKILL.md"), "# moodle-grades");
  mkdirSync(join(dir, ".agents", "skills", "half-written"));
  expect(botSkills(dir)).toEqual(["moodle-grades", "unslop"]);
});

test("a folder with no skills lists none", () => {
  expect(botSkills(mkdtempSync(join(tmpdir(), "chitti-claude-skills-")))).toEqual([]);
});
