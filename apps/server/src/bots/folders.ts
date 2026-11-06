import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { botMayUsePlugin, PLUGINS } from "@chitti/core/plugins.logic";
import type { Bot } from "@chitti/core/protocol";

export const botsRoot = (home: string) => join(home, "bots");
export const TEMPLATES = join(import.meta.dir, "templates");
export const BUILT_IN_SKILLS = join(import.meta.dir, "skills");
export const PLUGIN_SKILLS = join(import.meta.dir, "plugin-skills");
const BUILT_IN_MARK = ".chitti-built-in";
export const botFolder = (home: string, id: string) => join(botsRoot(home), id);
export const OWN_NOTES_HEADING = "## Your own notes";

export function ensureBotFolder(home: string, bot: Bot, sharedSkills: string | null = null) {
  const dir = botFolder(home, bot.id);
  const skills = join(dir, ".agents", "skills");
  mkdirSync(skills, { recursive: true });
  mkdirSync(join(dir, ".claude"), { recursive: true });
  const agents = join(dir, "AGENTS.md");
  const template = bot.template ? join(TEMPLATES, bot.template, "AGENTS.md") : null;
  const base =
    template && existsSync(template)
      ? readFileSync(template, "utf8").trimEnd()
      : `# ${bot.id}\n\n${bot.about}`.trimEnd();
  const instructions = bot.instructions?.trim();
  const previous = existsSync(agents) ? readFileSync(agents, "utf8") : null;
  const headingAt = previous?.indexOf(`\n${OWN_NOTES_HEADING}\n`) ?? -1;
  const ownNotes = previous && headingAt >= 0 ? previous.slice(headingAt + OWN_NOTES_HEADING.length + 2) : "";
  const text = [
    base,
    ...(instructions ? [`## Your instructions from Kausthubh\n\n${instructions}`] : []),
    `Chitti writes everything above "${OWN_NOTES_HEADING}" from your template and his instructions, so edits there don't last. What you write under that heading stays: note there which files in this folder you keep and when to read them.`,
    `${OWN_NOTES_HEADING}\n${ownNotes}`,
  ].join("\n\n");
  if (previous !== text) {
    if (previous !== null) {
      const history = join(dir, "notes", "instruction-history");
      mkdirSync(history, { recursive: true });
      writeFileSync(join(history, `${new Date().toISOString().replace(/[:.]/g, "-")}.md`), previous);
    }
    writeFileSync(agents, text);
  }
  const claude = join(dir, "CLAUDE.md");
  if (!existsSync(claude)) writeFileSync(claude, "@AGENTS.md\n");
  const claudeSkills = join(dir, ".claude", "skills");
  if (!existsSync(claudeSkills)) symlinkSync("../.agents/skills", claudeSkills);
  copyChittiSkills(skills, [
    BUILT_IN_SKILLS,
    ...(bot.template ? [join(TEMPLATES, bot.template, "skills")] : []),
    ...PLUGINS.filter((p) => botMayUsePlugin(bot.apps, p.id)).map((p) => join(PLUGIN_SKILLS, p.id)),
  ]);
  if (sharedSkills) linkSharedSkills(skills, sharedSkills, bot.skills);
  return dir;
}

export function builtInSkillNames(): string[] {
  return skillNames(BUILT_IN_SKILLS);
}

function skillNames(from: string): string[] {
  if (!existsSync(from)) return [];
  return readdirSync(from, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(from, d.name, "SKILL.md")))
    .map((d) => d.name)
    .sort();
}

function copyChittiSkills(into: string, sources: readonly string[]) {
  const skills = sources.flatMap((from) => skillNames(from).map((name) => ({ name, from: join(from, name) })));
  for (const name of readdirSync(into)) {
    const path = join(into, name);
    if (!skills.some((skill) => skill.name === name) && existsSync(join(path, BUILT_IN_MARK)))
      rmSync(path, { recursive: true, force: true });
  }
  for (const { name, from } of skills) {
    const to = join(into, name);
    if (isLink(to)) unlinkSync(to);
    if (sameFiles(from, to)) continue;
    rmSync(to, { recursive: true, force: true });
    cpSync(from, to, { recursive: true });
    writeFileSync(join(to, BUILT_IN_MARK), "Chitti writes this skill and replaces edits to it.\n");
  }
}

function sameFiles(from: string, to: string) {
  if (!existsSync(to)) return false;
  return (readdirSync(from, { recursive: true }) as string[]).every((file) => {
    const source = join(from, file);
    if (!statSync(source).isFile()) return true;
    const copy = join(to, file);
    return existsSync(copy) && readFileSync(copy, "utf8") === readFileSync(source, "utf8");
  });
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
