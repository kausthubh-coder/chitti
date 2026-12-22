import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureBotFolder } from "../../bots/folders.ts";
import { botSkills, MAX_IMAGE_BYTES, userContent } from "./claudeHarness.ts";

const bot = {
  id: "school",
  color: "blue" as const,
  blob: 0,
  job: "Handles Moodle.",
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
  const builtIn = ["calls", "cards", "memory", "messages", "pages", "phone", "workers"];
  expect(botSkills(dir)).toEqual([...builtIn, "unslop"].sort());

  mkdirSync(join(dir, ".agents", "skills", "moodle-grades"));
  writeFileSync(join(dir, ".agents", "skills", "moodle-grades", "SKILL.md"), "# moodle-grades");
  mkdirSync(join(dir, ".agents", "skills", "half-written"));
  expect(botSkills(dir)).toEqual([...builtIn, "moodle-grades", "unslop"].sort());
});

test("a folder with no skills lists none", () => {
  expect(botSkills(mkdtempSync(join(tmpdir(), "chitti-claude-skills-")))).toEqual([]);
});

test("a message with images reaches Claude as image blocks before its text; missing files are left out", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-claude-images-"));
  writeFileSync(join(dir, "shot.png"), "png bytes");
  writeFileSync(join(dir, "photo.JPG"), "jpg bytes");
  expect(await userContent("what's this?", [])).toBe("what's this?");
  expect(
    await userContent("what's this?", [join(dir, "shot.png"), join(dir, "gone.png"), join(dir, "photo.JPG")]),
  ).toEqual([
    { type: "image", source: { type: "base64", media_type: "image/png", data: btoa("png bytes") } },
    { type: "image", source: { type: "base64", media_type: "image/jpeg", data: btoa("jpg bytes") } },
    { type: "text", text: "what's this?" },
  ]);
});

test.if(Bun.which("sips") !== null)("an image too big for Claude is shrunk to a JPEG under the limit", async () => {
  const dir = mkdtempSync(join(tmpdir(), "chitti-claude-images-"));
  const big = join(dir, "big.bmp");
  const side = 1200;
  const header = Buffer.alloc(54);
  header.write("BM");
  header.writeUInt32LE(54 + side * side * 3, 2);
  header.writeUInt32LE(54, 10);
  header.writeUInt32LE(40, 14);
  header.writeInt32LE(side, 18);
  header.writeInt32LE(side, 22);
  header.writeUInt16LE(1, 26);
  header.writeUInt16LE(24, 28);
  const pixels = randomBytes(side * side * 3);
  writeFileSync(big, Buffer.concat([header, pixels]));
  const png = join(dir, "big.png");
  Bun.spawnSync(["sips", "-s", "format", "png", big, "--out", png]);
  expect(Bun.file(png).size).toBeGreaterThan(MAX_IMAGE_BYTES);

  const [block] = (await userContent("look", [png])) as {
    type: string;
    source: { media_type: string; data: string };
  }[];
  expect(block!.source.media_type).toBe("image/jpeg");
  expect(Buffer.from(block!.source.data, "base64").length).toBeLessThan(MAX_IMAGE_BYTES);
});
