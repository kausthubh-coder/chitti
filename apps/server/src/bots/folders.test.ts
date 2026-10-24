import { expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
  prefers: null,
  createdAt: 0,
};

test("a bot folder gets instructions for both harnesses and links every shared skill", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const shared = join(home, "shared");
  for (const name of ["unslop", "critly"]) {
    mkdirSync(join(shared, name), { recursive: true });
    writeFileSync(join(shared, name, "SKILL.md"), `# ${name}`);
  }
  mkdirSync(join(shared, "not-a-skill"));
  const dir = ensureBotFolder(home, bot, shared);
  expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toBe("# school\n\nHandles Moodle.\n");
  expect(readFileSync(join(dir, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
  expect(readFileSync(join(dir, ".claude", "skills", "unslop", "SKILL.md"), "utf8")).toBe("# unslop");
  expect(existsSync(join(dir, ".agents", "skills", "not-a-skill"))).toBe(false);

  rmSync(join(shared, "critly"), { recursive: true });
  ensureBotFolder(home, bot, shared);
  expect(() => lstatSync(join(dir, ".agents", "skills", "critly"))).toThrow();
  expect(readlinkSync(join(dir, ".agents", "skills", "unslop"))).toBe(join(shared, "unslop"));
});
