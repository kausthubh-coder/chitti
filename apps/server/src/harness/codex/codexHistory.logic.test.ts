import { expect, test } from "bun:test";
import { codexHistory } from "./codexHistory.logic.ts";

test("a Codex thread gives back messages, commands, tool results and edited files", () => {
  expect(
    codexHistory([
      {
        startedAt: 10,
        items: [
          { type: "userMessage", content: [{ type: "text", text: "Check the backup" }] },
          { type: "reasoning", summary: ["private"] },
          { type: "agentMessage", text: "Looking now.", startedAtMs: 11_000 },
          { type: "commandExecution", command: "ls backups", aggregatedOutput: "monday.zip", startedAtMs: 12_000 },
          {
            type: "mcpToolCall",
            tool: "use_account",
            arguments: { app: "drive" },
            result: { content: [{ type: "text", text: "3 files" }, { type: "image" }] },
            startedAtMs: 13_000,
          },
          { type: "mcpToolCall", tool: "react", arguments: {}, result: null, error: { message: "refused" } },
          { type: "fileChange", changes: [{ path: "files/notes.md" }], status: "completed", completedAtMs: 15_000 },
        ],
      },
      { startedAt: 20 },
    ]),
  ).toEqual([
    { at: 11_000, text: "Looking now." },
    { at: 12_000, tool: "Bash", input: "ls backups", text: "monday.zip" },
    { at: 13_000, tool: "use_account", input: '{"app":"drive"}', text: "3 files\n[image]" },
    { at: 10_000, tool: "react", input: "{}", text: '{"message":"refused"}' },
    { at: 15_000, tool: "Edit", input: "files/notes.md", text: "completed" },
  ]);
});
