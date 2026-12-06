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
import { join, resolve, sep } from "node:path";
import { botMayUsePlugin, PLUGINS } from "@chitti/core/plugins.logic";
import type { Bot, SharedSkill } from "@chitti/core/protocol";
import { parseSkillInvocation } from "./skillInvocation.logic.ts";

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
  linkSharedSkills(skills, sharedSkills, bot.skills);
  return dir;
}

export function builtInSkillNames(): string[] {
  return skillNames(BUILT_IN_SKILLS);
}

export function botSkillNames(cwd: string): string[] {
  return skillNames(join(cwd, ".agents", "skills"), true);
}

export function installedSkillInvocation(cwd: string, text: string) {
  const invocation = parseSkillInvocation(text);
  return invocation && botSkillNames(cwd).includes(invocation.name) ? invocation : null;
}

function hasSkill(dir: string) {
  return statSync(join(dir, "SKILL.md"), { throwIfNoEntry: false })?.isFile() ?? false;
}

function skillNames(from: string | null, includeLinks = false): string[] {
  if (!from || !existsSync(from)) return [];
  return readdirSync(from, { withFileTypes: true })
    .filter((d) => (d.isDirectory() || (includeLinks && d.isSymbolicLink())) && hasSkill(join(from, d.name)))
    .map((d) => d.name)
    .sort();
}

function copyChittiSkills(into: string, sources: readonly string[]) {
  const skills = new Map(sources.flatMap((from) => skillNames(from).map((name) => [name, join(from, name)] as const)));
  for (const entry of readdirSync(into, { withFileTypes: true })) {
    const path = join(into, entry.name);
    if (entry.isDirectory() && !skills.has(entry.name) && existsSync(join(path, BUILT_IN_MARK)))
      rmSync(path, { recursive: true, force: true });
  }
  for (const [name, from] of skills) {
    const to = join(into, name);
    const existing = lstatSync(to, { throwIfNoEntry: false });
    if (existing?.isSymbolicLink()) unlinkSync(to);
    if (existing?.isDirectory() && !existsSync(join(to, BUILT_IN_MARK))) continue;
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

function linkSharedSkills(into: string, from: string | null, chosen: readonly string[]) {
  const wanted = new Map<string, string>();
  if (from && chosen.length) {
    for (const name of skillNames(from, true)) if (chosen.includes(name)) wanted.set(name, resolve(from, name));
  }
  for (const entry of readdirSync(into, { withFileTypes: true })) {
    if (!entry.isSymbolicLink()) continue;
    const path = join(into, entry.name);
    if (readlinkSync(path) !== wanted.get(entry.name)) unlinkSync(path);
  }
  for (const [name, target] of wanted) {
    const path = join(into, name);
    if (!lstatSync(path, { throwIfNoEntry: false })) symlinkSync(target, path);
  }
}

function skillFrontmatter(dir: string): Record<string, unknown> {
  const text = readFileSync(join(dir, "SKILL.md"), "utf8");
  const frontmatter = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)^---[ \t]*\r?$/m.exec(text);
  if (frontmatter?.index !== 0) return {};
  try {
    const data = Bun.YAML.parse(frontmatter[1]!);
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function bundledSkillNames(dir: string, wrapper: string): string[] {
  const references = join(dir, "references");
  if (!statSync(references, { throwIfNoEntry: false })?.isDirectory()) return [];
  const names = new Set<string>();
  for (const file of readdirSync(references, { recursive: true }) as string[]) {
    const [filename, name, parent] = file.split(sep).reverse();
    if (parent === "skills" && name && name !== wrapper && (filename === "REFERENCE.md" || filename === "SKILL.md"))
      names.add(name);
  }
  return [...names].sort();
}

export function listSharedSkills(from: string | null): SharedSkill[] {
  if (!from) return [];
  return skillNames(from, true).map((name) => {
    const dir = join(from, name);
    const { description, "disable-model-invocation": typedOnly } = skillFrontmatter(dir);
    return {
      name,
      description:
        typeof description === "string"
          ? (description
              .trim()
              .replace(/\s+/g, " ")
              .split(/(?<=\.) /)[0] ?? "")
          : "",
      typedOnly: typedOnly === true,
      bundledSkills: bundledSkillNames(dir, name),
    };
  });
}
