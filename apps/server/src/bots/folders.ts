import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Bot } from "@chitti/core/protocol";

export const botsRoot = (home: string) => join(home, "bots");
export const botFolder = (home: string, id: string) => join(botsRoot(home), id);

export function ensureBotFolder(home: string, bot: Bot) {
  const dir = botFolder(home, bot.id);
  mkdirSync(join(dir, ".agents", "skills"), { recursive: true });
  const agents = join(dir, "AGENTS.md");
  if (!existsSync(agents)) writeFileSync(agents, `# ${bot.id}\n\n${bot.about}\n`);
  const claude = join(dir, "CLAUDE.md");
  if (!existsSync(claude)) writeFileSync(claude, "@AGENTS.md\n");
  return dir;
}
