import { expect, test } from "bun:test";
import { claudeToolStep, codexItemStep } from "./steps.logic.ts";

test("Codex items read as plain steps, and Chitti's own tools are hidden", () => {
  expect(codexItemStep({ type: "webSearch", query: "FIFA World Cup 2026 ticket prices official" })).toEqual({
    kind: "search",
    title: "Searched the web for “FIFA World Cup 2026 ticket prices official”",
  });
  expect(
    codexItemStep({ type: "commandExecution", command: "/bin/zsh -lc 'ls'", commandActions: [{ type: "listFiles" }] }),
  ).toEqual({
    kind: "command",
    title: "Listed files",
  });
  expect(codexItemStep({ type: "mcpToolCall", server: "cua_repl", tool: "exec" })).toEqual({
    kind: "browse",
    title: "Used the Mac",
  });
  expect(codexItemStep({ type: "mcpToolCall", server: "chitti", tool: "ask_question" })).toBeNull();
  expect(codexItemStep({ type: "reasoning" })).toBeNull();
});

test("Claude tool calls read the same way", () => {
  expect(claudeToolStep("WebFetch", { url: "https://www.rtings.com/laptop-stand" })).toEqual({
    kind: "browse",
    title: "Read rtings.com",
  });
  expect(claudeToolStep("mcp__chitti__request_approval", {})).toBeNull();
  expect(claudeToolStep("ToolSearch", { query: "select:mcp__chitti__ask_question" })).toBeNull();
  expect(claudeToolStep("mcp__executor__gmail_search", {})).toEqual({
    kind: "tool",
    title: "Used executor: gmail search",
  });
});
