import { expect, test } from "bun:test";
import { parentInstructionFiles } from "./claudeIsolation.logic.ts";

test("every folder above a bot's folder has its CLAUDE.md files excluded, up to the root, and the bot's own are kept", () => {
  expect(parentInstructionFiles("/Users/me/.chitti/bots/school")).toEqual([
    "/Users/me/.chitti/bots/CLAUDE.md",
    "/Users/me/.chitti/bots/CLAUDE.local.md",
    "/Users/me/.chitti/bots/.claude/CLAUDE.md",
    "/Users/me/.chitti/bots/.claude/rules/**",
    "/Users/me/.chitti/CLAUDE.md",
    "/Users/me/.chitti/CLAUDE.local.md",
    "/Users/me/.chitti/.claude/CLAUDE.md",
    "/Users/me/.chitti/.claude/rules/**",
    "/Users/me/CLAUDE.md",
    "/Users/me/CLAUDE.local.md",
    "/Users/me/.claude/CLAUDE.md",
    "/Users/me/.claude/rules/**",
    "/Users/CLAUDE.md",
    "/Users/CLAUDE.local.md",
    "/Users/.claude/CLAUDE.md",
    "/Users/.claude/rules/**",
    "/CLAUDE.md",
    "/CLAUDE.local.md",
    "/.claude/CLAUDE.md",
    "/.claude/rules/**",
  ]);
});
