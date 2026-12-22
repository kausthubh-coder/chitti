import { expect, test } from "bun:test";
import { claudeHistory } from "./claudeHistory.logic.ts";

const at = (second: number) => `2026-12-21T10:00:0${second}.000Z`;
const ms = (second: number) => Date.parse(at(second));
const lines = (...entries: unknown[]) => entries.map((entry) => JSON.stringify(entry)).join("\n");
const assistant = (second: number, ...content: unknown[]) => ({
  type: "assistant",
  timestamp: at(second),
  message: { content },
});
const result = (second: number, id: string, content: unknown) => ({
  type: "user",
  timestamp: at(second),
  message: { content: [{ type: "tool_result", tool_use_id: id, content }] },
});

test("a Claude session file gives back each tool call with what it returned", () => {
  const transcript = lines(
    { type: "user", timestamp: at(1), message: { content: "Check my grades" } },
    assistant(2, { type: "thinking", thinking: "private" }, { type: "text", text: "Opening Moodle." }),
    assistant(3, { type: "tool_use", id: "t1", name: "mcp__chitti__browser_computer", input: { action: "look" } }),
    result(4, "t1", [{ type: "text", text: "CSC 230: 56%" }, { type: "image" }]),
    assistant(5, { type: "tool_use", id: "t2", name: "Bash", input: { command: "ls" } }),
  );
  expect(claudeHistory(transcript)).toEqual([
    { at: ms(2), text: "Opening Moodle." },
    { at: ms(3), tool: "browser_computer", input: '{"action":"look"}', text: "CSC 230: 56%\n[image]" },
    { at: ms(5), tool: "Bash", input: '{"command":"ls"}', text: "" },
  ]);
});

test("after a compaction only its summary and later steps remain, and a half-read first line is skipped", () => {
  const transcript = `ge":{"content":"cut"}}\n${lines(
    assistant(1, { type: "tool_use", id: "old", name: "Read", input: {} }),
    { type: "system", subtype: "compact_boundary", timestamp: at(2) },
    { type: "user", timestamp: at(3), isCompactSummary: true, message: { content: "Summary: grades checked." } },
    { ...assistant(4, { type: "text", text: "From a subagent" }), isSidechain: true },
    assistant(5, { type: "text", text: "Next, the syllabus." }),
  )}`;
  expect(claudeHistory(transcript)).toEqual([
    { at: ms(3), text: "Summary: grades checked." },
    { at: ms(5), text: "Next, the syllabus." },
  ]);
});
