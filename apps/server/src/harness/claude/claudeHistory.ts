import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PastStep } from "../harness.ts";
import { claudeHistory } from "./claudeHistory.logic.ts";

const TAIL_BYTES = 32_000_000;

export async function readClaudeHistory(directory: string | undefined, session: string): Promise<PastStep[]> {
  const projects = join(directory ?? join(homedir(), ".claude"), "projects");
  if (!existsSync(projects)) return [];
  const path = readdirSync(projects)
    .map((project) => join(projects, project, `${session}.jsonl`))
    .find((candidate) => existsSync(candidate));
  if (!path) return [];
  const file = Bun.file(path);
  return claudeHistory(await file.slice(Math.max(0, file.size - TAIL_BYTES)).text());
}
