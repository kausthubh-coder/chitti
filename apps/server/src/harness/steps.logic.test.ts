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

test("the browser server reads as Chrome for both harnesses, whatever the code says", () => {
  expect(
    codexItemStep({ type: "mcpToolCall", server: "chitti_chrome", tool: "js", arguments: { code: "cua.getState()" } }),
  ).toEqual({ kind: "browse", title: "Used Chrome" });
  expect(claudeToolStep("mcp__chitti_chrome__js", { code: "await tab.goto('https://example.com')" })).toEqual({
    kind: "browse",
    title: "Used Chrome",
  });
});

test("reading a page names the site for both harnesses", () => {
  const step = { kind: "browse", title: "Read rtings.com" } as const;
  const url = "https://www.rtings.com/laptop-stand?ref=1";
  expect(codexItemStep({ type: "mcpToolCall", server: "chitti", tool: "read_page", arguments: { url } })).toEqual(step);
  expect(claudeToolStep("mcp__chitti__read_page", { url })).toEqual(step);
});

test("Claude tool calls read the same way", () => {
  expect(claudeToolStep("WebFetch", { url: "https://www.rtings.com/laptop-stand" })).toEqual({
    kind: "browse",
    title: "Read rtings.com",
  });
  expect(claudeToolStep("mcp__chitti__confirm_action", {})).toBeNull();
  expect(claudeToolStep("ToolSearch", { query: "select:mcp__chitti__ask_question" })).toBeNull();
  expect(claudeToolStep("mcp__accounts__gmail_search", {})).toEqual({
    kind: "tool",
    title: "Used accounts: gmail search",
  });
});
