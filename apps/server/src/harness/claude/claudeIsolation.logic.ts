import { dirname, join } from "node:path";

const INSTRUCTION_FILES = [
  "CLAUDE.md",
  "CLAUDE.local.md",
  join(".claude", "CLAUDE.md"),
  join(".claude", "rules", "**"),
];

export function parentInstructionFiles(cwd: string): string[] {
  const files: string[] = [];
  for (let dir = dirname(cwd); ; dir = dirname(dir)) {
    files.push(...INSTRUCTION_FILES.map((file) => join(dir, file)));
    if (dirname(dir) === dir) return files;
  }
}
