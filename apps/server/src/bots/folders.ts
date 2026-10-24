import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Bot } from "@chitti/core/protocol";

export const botsRoot = (home: string) => join(home, "bots");
export const TEMPLATES = join(import.meta.dir, "templates");
export const botFolder = (home: string, id: string) => join(botsRoot(home), id);

export function ensureBotFolder(home: string, bot: Bot, sharedSkills: string | null = null) {
  const dir = botFolder(home, bot.id);
  const skills = join(dir, ".agents", "skills");
  mkdirSync(skills, { recursive: true });
  mkdirSync(join(dir, ".claude"), { recursive: true });
  const agents = join(dir, "AGENTS.md");
  const template = bot.template ? join(TEMPLATES, bot.template, "AGENTS.md") : null;
  if (template && existsSync(template)) {
    const text = readFileSync(template, "utf8");
    if (!existsSync(agents) || readFileSync(agents, "utf8") !== text) writeFileSync(agents, text);
  } else if (!existsSync(agents)) writeFileSync(agents, `# ${bot.id}\n\n${bot.about}\n`);
  const claude = join(dir, "CLAUDE.md");
  if (!existsSync(claude)) writeFileSync(claude, "@AGENTS.md\n");
  const claudeSkills = join(dir, ".claude", "skills");
  if (!existsSync(claudeSkills)) symlinkSync("../.agents/skills", claudeSkills);
  if (sharedSkills) linkSharedSkills(skills, sharedSkills, bot.skills);
  return dir;
}

function linkSharedSkills(into: string, from: string, chosen: readonly string[]) {
  const shared = existsSync(from)
    ? readdirSync(from, { withFileTypes: true }).filter(
        (d) =>
          chosen.includes(d.name) &&
          (d.isDirectory() || d.isSymbolicLink()) &&
          existsSync(join(from, d.name, "SKILL.md")),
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

export function listSharedSkills(from: string | null): { name: string; description: string }[] {
  if (!from || !existsSync(from)) return [];
  return readdirSync(from, { withFileTypes: true })
    .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && existsSync(join(from, d.name, "SKILL.md")))
    .map((d) => {
      const text = readFileSync(join(from, d.name, "SKILL.md"), "utf8");
      const description = /^description:\s*["']?(.*?)["']?\s*$/m.exec(text)?.[1] ?? "";
      return { name: d.name, description: description.split(/(?<=\.)\s/)[0] ?? "" };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
