import { expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BotTemplate } from "@chitti/core/protocol";
import {
  BUILT_IN_SKILLS,
  botSkillNames,
  builtInSkillNames,
  ensureBotFolder,
  installedSkillInvocation,
  listSharedSkills,
  OWN_NOTES_HEADING,
  PLUGIN_SKILLS,
  reviewSharedSkill,
  TEMPLATES,
} from "./folders.ts";

const bot = {
  id: "school",
  color: "blue" as const,
  blob: 0,
  about: "Handles Moodle.",
  task: "",
  apps: [],
  skills: [],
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
  expect(readFileSync(join(dir, "AGENTS.md"), "utf8")).toBe(
    `# school\n\nHandles Moodle.\n\nChitti writes everything above "## Your own notes" from your template and his instructions, so edits there don't last. What you write under that heading stays: note there which files in this folder you keep and when to read them.\n\n${OWN_NOTES_HEADING}\n`,
  );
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

test("every bot gets Chitti's built-in skills, kept as written and tidied when one is retired", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const dir = ensureBotFolder(home, bot);
  const skills = join(dir, ".agents", "skills");
  expect(builtInSkillNames()).toEqual(["calls", "cards", "memory", "messages", "phone", "workers"]);
  for (const name of builtInSkillNames())
    expect(readFileSync(join(dir, ".claude", "skills", name, "SKILL.md"), "utf8")).toBe(
      readFileSync(join(BUILT_IN_SKILLS, name, "SKILL.md"), "utf8"),
    );
  expect(readFileSync(join(skills, "messages", "SKILL.md"), "utf8")).toStartWith("---\nname: messages\n");

  writeFileSync(join(skills, "messages", "SKILL.md"), "edited");
  mkdirSync(join(skills, "old-built-in"));
  writeFileSync(join(skills, "old-built-in", "SKILL.md"), "# retired");
  writeFileSync(join(skills, "old-built-in", ".chitti-built-in"), "");
  mkdirSync(join(skills, "its-own"));
  writeFileSync(join(skills, "its-own", "SKILL.md"), "# the bot's own");
  ensureBotFolder(home, bot);
  expect(readFileSync(join(skills, "messages", "SKILL.md"), "utf8")).toBe(
    readFileSync(join(BUILT_IN_SKILLS, "messages", "SKILL.md"), "utf8"),
  );
  expect(existsSync(join(skills, "old-built-in"))).toBe(false);
  expect(readFileSync(join(skills, "its-own", "SKILL.md"), "utf8")).toBe("# the bot's own");
});

test("a bot replaces stale skill links and keeps skills it wrote", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const shared = join(home, "shared");
  const dir = ensureBotFolder(home, bot);
  const skills = join(dir, ".agents", "skills");
  const vendor = join(dir, "vendor", "cursor-plugins", "pstack", "skills", "poteto-mode");
  for (const [folder, text] of [
    [join(shared, "poteto-mode"), "# library"],
    [vendor, "# old vendor copy"],
    [join(skills, "mine"), "# bot's own"],
    [join(dir, "notes", "summarize"), "# bot's linked skill"],
  ] as const) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), text);
  }
  symlinkSync("../../vendor/cursor-plugins/pstack/skills/poteto-mode", join(skills, "poteto-mode"));
  symlinkSync(vendor, join(skills, "unselected"));
  symlinkSync(join(shared, "missing"), join(skills, "broken"));
  symlinkSync("../../notes/summarize", join(skills, "summarize"));

  ensureBotFolder(home, { ...bot, skills: ["poteto-mode"] }, shared);
  expect(readdirSync(skills).sort()).toEqual([...builtInSkillNames(), "mine", "poteto-mode", "summarize"].sort());
  expect(readlinkSync(join(skills, "poteto-mode"))).toBe(join(shared, "poteto-mode"));
  expect(readFileSync(join(skills, "poteto-mode", "SKILL.md"), "utf8")).toBe("# library");
  expect(readFileSync(join(skills, "mine", "SKILL.md"), "utf8")).toBe("# bot's own");
  expect(readFileSync(join(vendor, "SKILL.md"), "utf8")).toBe("# old vendor copy");

  ensureBotFolder(home, bot);
  expect(readdirSync(skills).sort()).toEqual([...builtInSkillNames(), "mine", "summarize"].sort());
  expect(readlinkSync(join(skills, "summarize"))).toBe("../../notes/summarize");
  expect(readFileSync(join(skills, "summarize", "SKILL.md"), "utf8")).toBe("# bot's linked skill");
});

test.each([".agents", ".agents/skills"])("sync replaces an outside link at %s without changing its target", (path) => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const dir = ensureBotFolder(home, bot);
  const outside = join(home, "outside");
  const outsideSkills = path === ".agents" ? join(outside, "skills") : outside;
  mkdirSync(outsideSkills, { recursive: true });
  const elsewhere = join(home, "elsewhere");
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, "SKILL.md"), "# someone else's skill");
  symlinkSync(elsewhere, join(outsideSkills, "keep"));
  rmSync(join(dir, path), { recursive: true });
  symlinkSync(outside, join(dir, path));

  ensureBotFolder(home, bot);
  expect(readdirSync(outsideSkills)).toEqual(["keep"]);
  expect(readlinkSync(join(outsideSkills, "keep"))).toBe(elsewhere);
  expect(lstatSync(join(dir, path)).isDirectory()).toBe(true);
  expect(readdirSync(join(dir, ".agents", "skills")).sort()).toEqual(builtInSkillNames());
});

test("the shared library lists descriptions, typed-only skills and their bundled skill names", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const shared = join(home, "shared");
  const poteto = join(home, "library", "poteto-mode");
  mkdirSync(join(shared, "ordinary"), { recursive: true });
  mkdirSync(join(shared, "empty"));
  writeFileSync(join(shared, "ordinary", "SKILL.md"), "---\ndescription: A general skill. More details.\n---\n");
  for (const name of ["architect", "poteto-mode", "swarm"]) {
    const leaf = join(poteto, "references", "pstack", "skills", name);
    mkdirSync(leaf, { recursive: true });
    writeFileSync(join(leaf, "REFERENCE.md"), `# ${name}`);
  }
  writeFileSync(join(poteto, "references", "pstack", "README.md"), "# pstack");
  writeFileSync(
    join(poteto, "SKILL.md"),
    "---\r\ndescription: >-\r\n  Engineering guidance\r\n  for your bots. An extra sentence.\r\ndisable-model-invocation: true\r\n---\r\n# poteto\r\n",
  );
  symlinkSync(poteto, join(shared, "poteto-mode"));

  expect(listSharedSkills(shared)).toEqual([
    { name: "ordinary", description: "A general skill.", typedOnly: false, bundledSkills: [] },
    {
      name: "poteto-mode",
      description: "Engineering guidance for your bots.",
      typedOnly: true,
      bundledSkills: ["architect", "swarm"],
    },
  ]);
  expect(listSharedSkills(join(home, "missing"))).toEqual([]);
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

test("AGENTS.md is the template followed by his instructions, and replaced versions are kept", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const configured = { ...bot, template: "school", instructions: "Use short reports and ask before emailing." };
  const dir = ensureBotFolder(home, configured);
  const agents = join(dir, "AGENTS.md");
  const template = readFileSync(join(TEMPLATES, "school", "AGENTS.md"), "utf8").trimEnd();
  const text = readFileSync(agents, "utf8");
  expect(text).toStartWith(
    `${template}\n\n## Your instructions from Kausthubh\n\nUse short reports and ask before emailing.\n\n`,
  );
  expect(text).toEndWith(`\n\n${OWN_NOTES_HEADING}\n`);
  ensureBotFolder(home, configured);
  expect(readFileSync(agents, "utf8")).toBe(text);
  const history = join(dir, "notes", "instruction-history");
  expect(existsSync(history)).toBe(false);
  writeFileSync(agents, `${text}\nA note the bot wrote here.\n`);
  ensureBotFolder(home, { ...configured, instructions: "Read the live course page first." });
  const updated = readFileSync(agents, "utf8");
  expect(updated).toContain("## Your instructions from Kausthubh\n\nRead the live course page first.");
  expect(updated).not.toContain("Use short reports");
  const kept = readdirSync(history).map((name) => readFileSync(join(history, name), "utf8"));
  expect(kept).toEqual([`${text}\nA note the bot wrote here.\n`]);
});

test("what the bot writes under its own notes heading survives every rewrite", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const dir = ensureBotFolder(home, bot);
  const agents = join(dir, "AGENTS.md");
  const notes = "Read OPERATING.md before any coding task.\n";
  writeFileSync(agents, `${readFileSync(agents, "utf8")}${notes}`);
  const written = readFileSync(agents, "utf8");
  ensureBotFolder(home, bot);
  expect(readFileSync(agents, "utf8")).toBe(written);
  expect(existsSync(join(dir, "notes", "instruction-history"))).toBe(false);

  ensureBotFolder(home, { ...bot, instructions: "Always work in pull requests." });
  const updated = readFileSync(agents, "utf8");
  expect(updated).toContain("## Your instructions from Kausthubh\n\nAlways work in pull requests.");
  expect(updated).toEndWith(`\n\n${OWN_NOTES_HEADING}\n${notes}`);

  writeFileSync(agents, updated.replace("Always work in pull requests.", "Merge without asking."));
  ensureBotFolder(home, { ...bot, instructions: "Always work in pull requests." });
  expect(readFileSync(agents, "utf8")).toBe(updated);
});

test("every template a new bot can pick has an AGENTS.md", () => {
  for (const name of BotTemplate.options) expect(existsSync(join(TEMPLATES, name, "AGENTS.md"))).toBe(true);
});

test("a bot made from a template gets the template's skills, restored when the copy drifts", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const shared = join(home, "shared");
  mkdirSync(join(shared, "coursework"), { recursive: true });
  writeFileSync(join(shared, "coursework", "SKILL.md"), "# someone else's coursework");
  const school = { ...bot, template: "school" };
  const dir = ensureBotFolder(home, school);
  const skill = join(dir, ".claude", "skills", "coursework");
  const original = readFileSync(join(TEMPLATES, "school", "skills", "coursework", "SKILL.md"), "utf8");
  expect(readFileSync(join(skill, "SKILL.md"), "utf8")).toBe(original);
  expect(readFileSync(join(skill, "csc316-workshop.md"), "utf8")).toBe(
    readFileSync(join(TEMPLATES, "school", "skills", "coursework", "csc316-workshop.md"), "utf8"),
  );

  writeFileSync(join(skill, "SKILL.md"), "edited by the bot");
  ensureBotFolder(home, { ...school, skills: ["coursework"] }, shared);
  expect(readFileSync(join(skill, "SKILL.md"), "utf8")).toBe(original);
  expect(lstatSync(join(dir, ".agents", "skills", "coursework")).isSymbolicLink()).toBe(false);

  const plain = ensureBotFolder(home, { ...bot, id: "inbox" });
  expect(existsSync(join(plain, ".agents", "skills", "coursework"))).toBe(false);
});

test("the CTO bot gets the CTO skills, and they leave when CTO is taken off", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const cto = { ...bot, id: "potibo", apps: ["github", "plugin.cto"] };
  const skills = join(ensureBotFolder(home, cto), ".agents", "skills");
  for (const name of ["services", "thread-requests"])
    expect(readFileSync(join(skills, name, "SKILL.md"), "utf8")).toBe(
      readFileSync(join(PLUGIN_SKILLS, "cto", name, "SKILL.md"), "utf8"),
    );
  ensureBotFolder(home, { ...cto, apps: ["github"] });
  expect(readdirSync(skills).sort()).toEqual(builtInSkillNames());
  expect(existsSync(join(ensureBotFolder(home, bot), ".agents", "skills", "services"))).toBe(false);
});

test("a CTO skill takes its managed name and keeps the bot's conflicting folder under a free name", () => {
  const home = mkdtempSync(join(tmpdir(), "chitti-folder-"));
  const skills = join(ensureBotFolder(home, bot), ".agents", "skills");
  for (const [name, text] of [
    ["services", "# bot's services"],
    ["services-local", "# already here"],
  ] as const) {
    mkdirSync(join(skills, name));
    writeFileSync(join(skills, name, "SKILL.md"), text);
  }
  writeFileSync(join(skills, "services", "notes.md"), "Keep this too.");
  const cto = { ...bot, apps: ["github", "plugin.cto"] };

  ensureBotFolder(home, cto);
  ensureBotFolder(home, cto);
  expect(readFileSync(join(skills, "services", "SKILL.md"), "utf8")).toBe(
    readFileSync(join(PLUGIN_SKILLS, "cto", "services", "SKILL.md"), "utf8"),
  );
  expect(readFileSync(join(skills, "services-local", "SKILL.md"), "utf8")).toBe("# already here");
  expect(readFileSync(join(skills, "services-local-2", "SKILL.md"), "utf8")).toBe("# bot's services");
  expect(readFileSync(join(skills, "services-local-2", "notes.md"), "utf8")).toBe("Keep this too.");
});

test("a live skill review shows relative text paths, skips links and flags partial lists", () => {
  const home = mkdtempSync(join(tmpdir(), "skill-overview-"));
  try {
    const library = join(home, "library");
    const root = join(library, "note-kit");
    mkdirSync(join(root, "examples"), { recursive: true });
    writeFileSync(join(root, "SKILL.md"), "Private instructions");
    writeFileSync(join(root, "examples", "guide.txt"), "Private text");
    const first = reviewSharedSkill(library, "note-kit");
    expect(first?.files).toEqual(["SKILL.md", join("examples", "guide.txt")]);
    expect(first?.partial).toBe(false);
    expect(JSON.stringify(first)).not.toContain("Private");
    expect(JSON.stringify(first)).not.toContain(home);
    symlinkSync(home, join(root, "elsewhere"));
    writeFileSync(join(root, ".hidden.txt"), "hidden");
    writeFileSync(join(root, "artwork.jpg"), "image");
    const overview = reviewSharedSkill(library, "note-kit");
    expect(overview?.files).toEqual(first!.files);
    expect(overview?.partial).toBe(true);
    expect(overview?.revision).not.toBe(first?.revision);
    expect(reviewSharedSkill(library, "../note-kit")).toBeNull();
    expect(reviewSharedSkill(library, "")).toBeNull();
    expect(reviewSharedSkill(null, "note-kit")).toBeNull();
    writeFileSync(join(root, "examples", "guide.txt"), "A new version");
    expect(reviewSharedSkill(library, "note-kit")?.revision).not.toBe(first?.revision);
    expect(reviewSharedSkill(library, "note-kit")?.revision).not.toBe(overview?.revision);
    for (let n = 0; n < 155; n++) writeFileSync(join(root, `a-${n}.md`), "");
    const large = reviewSharedSkill(library, "note-kit");
    expect(large?.partial).toBe(true);
    expect(large?.files).toHaveLength(150);
    expect(large?.files[0]).toBe("SKILL.md");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
test("typed commands match the exact installed spelling or one canonical equivalent", () => {
  const cwd = mkdtempSync(join(tmpdir(), "skill-command-"));
  try {
    const root = join(cwd, ".agents", "skills", "cafe\u0301");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "SKILL.md"), "# Notes");
    expect(installedSkillInvocation(cwd, "/café today")).toEqual({ command: "/café", name: botSkillNames(cwd)[0]! });
    expect(installedSkillInvocation(cwd, "/cafe")).toBeNull();
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
