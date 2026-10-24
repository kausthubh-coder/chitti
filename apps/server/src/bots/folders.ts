import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Bot } from "@chitti/core/protocol";

export const botsRoot = (home: string) => join(home, "bots");
export const botFolder = (home: string, id: string) => join(botsRoot(home), id);

export function ensureBotFolder(home: string, bot: Bot, sharedSkills: string | null = null) {
  const dir = botFolder(home, bot.id);
  const skills = join(dir, ".agents", "skills");
  mkdirSync(skills, { recursive: true });
  mkdirSync(join(dir, ".claude"), { recursive: true });
  const agents = join(dir, "AGENTS.md");
  if (!existsSync(agents)) writeFileSync(agents, `# ${bot.id}\n\n${bot.about}\n`);
  const claude = join(dir, "CLAUDE.md");
  if (!existsSync(claude)) writeFileSync(claude, "@AGENTS.md\n");
  const claudeSkills = join(dir, ".claude", "skills");
  if (!existsSync(claudeSkills)) symlinkSync("../.agents/skills", claudeSkills);
  if (sharedSkills) linkSharedSkills(skills, sharedSkills);
  return dir;
}

function linkSharedSkills(into: string, from: string) {
  const shared = existsSync(from)
    ? readdirSync(from, { withFileTypes: true }).filter(
        (d) => (d.isDirectory() || d.isSymbolicLink()) && existsSync(join(from, d.name, "SKILL.md")),
      )
    : [];
  const wanted = new Set(shared.map((d) => d.name));
  for (const name of readdirSync(into)) {
    const path = join(into, name);
    if (lstatSync(path).isSymbolicLink() && readlinkSync(path).startsWith(from) && !wanted.has(name)) unlinkSync(path);
  }
  for (const d of shared) {
    const link = join(into, d.name);
    if (!existsSync(link) && !isLink(link)) symlinkSync(join(from, d.name), link);
  }
}

function isLink(path: string) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}
