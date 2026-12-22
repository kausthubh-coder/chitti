import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { botMayUsePlugin, PLUGINS } from "@chitti/core/plugins.logic";
import type { Bot, SharedSkill, SkillReview } from "@chitti/core/protocol";
import { parseSkillInvocation } from "@chitti/core/skillInvocation.logic";
import { dayAndTime } from "../text.logic.ts";

export const botsRoot = (home: string) => join(home, "bots");
export const TEMPLATES = join(import.meta.dir, "templates");
export const BUILT_IN_SKILLS = join(import.meta.dir, "skills");
export const PLUGIN_SKILLS = join(import.meta.dir, "plugin-skills");
const BUILT_IN_MARK = ".chitti-built-in";
const RETIRED_SKILL_SOURCES = [join("vendor", "cursor-plugins", "pstack"), join("vendor", "tstack")];
export const botFolder = (home: string, id: string) => join(botsRoot(home), id);
export async function botFile(home: string, id: string, path: string) {
  const folder = await realpath(botFolder(home, id)).catch(() => null);
  const file = folder ? await realpath(resolve(folder, path)).catch(() => null) : null;
  const info = file ? await stat(file).catch(() => null) : null;
  if (!folder || !file?.startsWith(folder + sep) || !info?.isFile())
    throw new Error(`There's no file at ${path} in your folder. Use a path like files/resume.pdf.`);
  return { path: file, size: info.size };
}
export function ensureBotFolder(home: string, bot: Bot, sharedSkills: string | null = null) {
  const dir = botFolder(home, bot.id);
  const agentsDir = join(dir, ".agents");
  const skills = join(agentsDir, "skills");
  mkdirSync(dir, { recursive: true });
  const botRoot = realpathSync(dir);
  ensureSkillDirectory(botRoot, agentsDir);
  ensureSkillDirectory(botRoot, skills);
  mkdirSync(join(dir, ".claude"), { recursive: true });
  const agents = join(dir, "AGENTS.md");
  const template = bot.template ? join(TEMPLATES, bot.template, "AGENTS.md") : null;
  const base =
    template && existsSync(template)
      ? readFileSync(template, "utf8").trimEnd()
      : `# ${bot.id}\n\n${bot.about}`.trimEnd();
  const instructions = bot.instructions?.trim();
  const previous = existsSync(agents) ? readFileSync(agents, "utf8") : null;
  const text = [
    base,
    ...(instructions ? [`## Your instructions from Kausthubh\n\n${instructions}`] : []),
    "Chitti writes this file from your role and his instructions, so an edit here doesn't last.",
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
  const sources = [
    BUILT_IN_SKILLS,
    ...(bot.template ? [join(TEMPLATES, bot.template, "skills")] : []),
    ...PLUGINS.filter((p) => botMayUsePlugin(bot.apps, p.id)).map((p) => join(PLUGIN_SKILLS, p.id)),
  ];
  syncSkills(botRoot, skills, sources, sharedSkills, bot.skills);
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
  if (!invocation) return null;
  const installed = botSkillNames(cwd);
  if (installed.includes(invocation.name)) return invocation;
  const matches = installed.filter((name) => name.normalize("NFC") === invocation.name.normalize("NFC"));
  return matches.length === 1 ? { ...invocation, name: matches[0]! } : null;
}

function hasSkill(dir: string) {
  const file = join(dir, "SKILL.md");
  try {
    if (!statSync(file).isFile()) return false;
    accessSync(file, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function skillNames(from: string | null, includeLinks = false): string[] {
  if (!from) return [];
  try {
    return readdirSync(from, { withFileTypes: true })
      .filter((d) => (d.isDirectory() || (includeLinks && d.isSymbolicLink())) && hasSkill(join(from, d.name)))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

function linkTarget(path: string) {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function inside(root: string, path: string | null) {
  if (!path) return false;
  const rel = relative(root, path);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function ensureSkillDirectory(botRoot: string, path: string) {
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() && !inside(botRoot, linkTarget(path)))
    unlinkSync(path);
  mkdirSync(path, { recursive: true });
}

function syncSkills(
  botRoot: string,
  into: string,
  sources: readonly string[],
  library: string | null,
  chosen: readonly string[],
) {
  const managed = new Map<string, { kind: "copy" | "link"; source: string }>();
  for (const source of sources)
    for (const name of skillNames(source)) managed.set(name, { kind: "copy", source: join(source, name) });
  if (library && chosen.length) {
    for (const name of skillNames(library, true))
      if (chosen.includes(name) && !managed.has(name))
        managed.set(name, { kind: "link", source: resolve(library, name) });
  }

  for (const entry of readdirSync(into, { withFileTypes: true })) {
    const { name } = entry;
    const path = join(into, name);
    const wanted = managed.get(name);
    if (entry.isDirectory() && existsSync(join(path, BUILT_IN_MARK))) {
      if (wanted?.kind !== "copy") rmSync(path, { recursive: true, force: true });
      continue;
    }
    if (entry.isSymbolicLink()) {
      if (wanted?.kind === "link" && readlinkSync(path) === wanted.source) continue;
      const target = linkTarget(path);
      if (!inside(botRoot, target) || RETIRED_SKILL_SOURCES.some((source) => inside(join(botRoot, source), target))) {
        unlinkSync(path);
        continue;
      }
    }
    if (wanted) {
      let saved = `${name}-local`;
      for (let n = 2; managed.has(saved) || lstatSync(join(into, saved), { throwIfNoEntry: false }); n++)
        saved = `${name}-local-${n}`;
      renameSync(path, join(into, saved));
    }
  }

  for (const [name, { kind, source }] of managed) {
    const to = join(into, name);
    if (kind === "link") {
      if (!lstatSync(to, { throwIfNoEntry: false })) symlinkSync(source, to);
      continue;
    }
    if (sameFiles(source, to)) continue;
    rmSync(to, { recursive: true, force: true });
    cpSync(source, to, { recursive: true });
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
  return skillNames(from, true).flatMap((name) => {
    const dir = join(from, name);
    try {
      const { description, "disable-model-invocation": typedOnly } = skillFrontmatter(dir);
      return [
        {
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
        },
      ];
    } catch {
      return [];
    }
  });
}

export function reviewSharedSkill(library: string | null, name: string): SkillReview | null {
  if (!library || !skillNames(library, true).includes(name)) return null;
  try {
    const root = realpathSync(join(library, name));
    const files: string[] = [];
    const hash = createHash("sha256");
    let partial = false;
    let folders = 0;
    let seen = 0;
    const main = join(root, "SKILL.md");
    const metadata = lstatSync(main);
    if (!metadata.isFile()) return null;
    files.push("SKILL.md");
    hash.update(JSON.stringify([root, metadata.size, metadata.mtimeMs, metadata.ino, metadata.ctimeMs]));
    function visit(dir: string) {
      if (++folders > 80) {
        partial = true;
        return;
      }
      const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (++seen > 600 || files.length >= 150) {
          partial = true;
          return;
        }
        if (dir === root && entry.name === "SKILL.md") continue;
        if (
          entry.name.startsWith(".") ||
          entry.isSymbolicLink() ||
          ["node_modules", "vendor", "dist", "build"].includes(entry.name)
        ) {
          partial = true;
          continue;
        }
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
          visit(path);
          continue;
        }
        if (!entry.isFile() || !/\.(md|txt|rst|json|ya?ml|toml|csv|py|m?js|ts|sh|html|css)$/i.test(entry.name)) {
          partial = true;
          continue;
        }
        const file = relative(root, path);
        const stat = lstatSync(path);
        if (!stat.isFile()) {
          partial = true;
          continue;
        }
        files.push(file);
        hash.update(JSON.stringify([file, stat.size, stat.mtimeMs, stat.ino, stat.ctimeMs]));
      }
    }
    visit(root);
    return { files, partial, revision: hash.update(JSON.stringify({ partial })).digest("hex") };
  } catch {
    return null;
  }
}

export const SEARCHED_FILES = 400;
const SEARCHED_BYTES = 300_000;
const TEXT_FILE = /\.(?:md|txt|csv|tsv|json|ya?ml|html?|tex|srt|vtt)$/i;

export const isSearchable = ({ file, size }: { file: string; size: number }) =>
  TEXT_FILE.test(file) && size <= SEARCHED_BYTES;

export const readText = (folder: string, file: string) =>
  Bun.file(join(folder, file))
    .text()
    .catch(() => "");

export async function textFiles(folder: string) {
  const files = filesIn(folder).filter(isSearchable);
  return Promise.all(
    files.slice(0, SEARCHED_FILES).map(async ({ file, at }) => ({ file, at, text: await readText(folder, file) })),
  );
}

const RECENT_FILES = 40;
const FILES_LOOKED_AT = 5_000;
const WRITTEN_BY_CHITTI = ["CLAUDE.md", "AGENTS.md", join("notes", "instruction-history")];

export function filesIn(folder: string) {
  const found: { file: string; at: number; size: number }[] = [];
  let looked = 0;
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (++looked > FILES_LOOKED_AT) return;
      if (entry.name.startsWith(".") || entry.isSymbolicLink() || entry.name === "node_modules") continue;
      const path = join(dir, entry.name);
      if (WRITTEN_BY_CHITTI.includes(relative(folder, path))) continue;
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) {
        const { mtimeMs, size } = lstatSync(path);
        found.push({ file: relative(folder, path), at: mtimeMs, size });
      }
    }
  };
  if (existsSync(folder)) visit(folder);
  return found.sort((a, b) => b.at - a.at);
}

export function recentFiles(folder: string): string[] {
  return filesIn(folder)
    .slice(0, RECENT_FILES)
    .map(({ file, at }) => `${file} (${dayAndTime(at)})`);
}
