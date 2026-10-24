import { expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureBotFolder } from "./folders.ts";

const bot = {
  id: "school",
  color: "blue" as const,
  blob: 0,
  about: "Handles Moodle.",
  task: "",
  apps: [],
  skills: [],
  prefers: null,
  createdAt: 0,
};

test("a bot folder gets instructions for both harnesses and links only the skills chosen for it", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const shared = join(home, "shared");
  for (const name of ["unslop", "critly"]) {
    mkdirSync(join(shared, name), { recursive: true });
    writeFileSync(join(shared, name, "SKILL.md"), `# ${name}`);
  }
  mkdirSync(join(shared, "not-a-skill"));
  const dir = ensureBotFolder(home, { ...bot, skills: ["unslop", "not-a-skill"] }, shared);
  expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toBe("# school\n\nHandles Moodle.\n");
  expect(readFileSync(join(dir, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
  expect(readFileSync(join(dir, ".claude", "skills", "unslop", "SKILL.md"), "utf8")).toBe("# unslop");
  expect(existsSync(join(dir, ".agents", "skills", "critly"))).toBe(false);
  expect(existsSync(join(dir, ".agents", "skills", "not-a-skill"))).toBe(false);

  ensureBotFolder(home, { ...bot, skills: ["critly"] }, shared);
  expect(() => lstatSync(join(dir, ".agents", "skills", "unslop"))).toThrow();
  expect(readlinkSync(join(dir, ".agents", "skills", "critly"))).toBe(join(shared, "critly"));

  ensureBotFolder(home, bot, shared);
  expect(() => lstatSync(join(dir, ".agents", "skills", "critly"))).toThrow();
});

test("a bot made from a template gets the template's instructions, refreshed when the template changes", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const dir = ensureBotFolder(home, { ...bot, template: "school" });
  const text = readFileSync(join(dir, "AGENTS.md"), "utf8");
  expect(text).toStartWith("# school\n\nYou are Kausthubh's school bot.");
  writeFileSync(join(dir, "AGENTS.md"), "stale");
  ensureBotFolder(home, { ...bot, template: "school" });
  expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toBe(text);
  writeFileSync(join(dir, "notes.md"), "mine");
  ensureBotFolder(home, { ...bot, template: "school" });
  expect(readFileSync(join(dir, "notes.md"), "utf8")).toBe("mine");
});
