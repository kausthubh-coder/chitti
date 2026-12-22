import { expect, test } from "bun:test";
import { instructionFiles } from "./claudeIsolation.logic.ts";

test("no AGENTS.md or CLAUDE.md reaches a bot: its own folder's and every parent's are excluded, up to the root", () => {
  expect(instructionFiles("/Users/me/.chitti/bots/school")).toEqual([
    "/Users/me/.chitti/bots/school/AGENTS.md",
    "/Users/me/.chitti/bots/school/CLAUDE.md",
    "/Users/me/.chitti/bots/school/CLAUDE.local.md",
    "/Users/me/.chitti/bots/school/.claude/CLAUDE.md",
    "/Users/me/.chitti/bots/school/.claude/rules/**",
    "/Users/me/.chitti/bots/AGENTS.md",
    "/Users/me/.chitti/bots/CLAUDE.md",
    "/Users/me/.chitti/bots/CLAUDE.local.md",
    "/Users/me/.chitti/bots/.claude/CLAUDE.md",
    "/Users/me/.chitti/bots/.claude/rules/**",
    "/Users/me/.chitti/AGENTS.md",
    "/Users/me/.chitti/CLAUDE.md",
    "/Users/me/.chitti/CLAUDE.local.md",
    "/Users/me/.chitti/.claude/CLAUDE.md",
    "/Users/me/.chitti/.claude/rules/**",
    "/Users/me/AGENTS.md",
    "/Users/me/CLAUDE.md",
    "/Users/me/CLAUDE.local.md",
    "/Users/me/.claude/CLAUDE.md",
    "/Users/me/.claude/rules/**",
    "/Users/AGENTS.md",
    "/Users/CLAUDE.md",
    "/Users/CLAUDE.local.md",
    "/Users/.claude/CLAUDE.md",
    "/Users/.claude/rules/**",
    "/AGENTS.md",
    "/CLAUDE.md",
    "/CLAUDE.local.md",
    "/.claude/CLAUDE.md",
    "/.claude/rules/**",
  ]);
});
