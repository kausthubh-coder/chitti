import type { PastStep } from "../harness.ts";

type Block = {
  type: string;
  id?: string;
  name?: string;
  input?: unknown;
  text?: string;
  tool_use_id?: string;
  content?: string | { type: string; text?: string }[];
};
type Entry = {
  type?: string;
  subtype?: string;
  isSidechain?: boolean;
  isCompactSummary?: boolean;
  timestamp?: string;
  message?: { content?: string | Block[] };
};

const textOf = (content: Block["content"] | Block[]) =>
  typeof content === "string"
    ? content
    : (content ?? []).map((block) => (block.type === "text" ? (block.text ?? "") : `[${block.type}]`)).join("\n");

function parse(line: string): Entry | null {
  try {
    return JSON.parse(line) as Entry;
  } catch {
    return null;
  }
}

export function claudeHistory(transcript: string): PastStep[] {
  let steps: PastStep[] = [];
  const open = new Map<string, PastStep>();
  for (const line of transcript.split("\n")) {
    const entry = line ? parse(line) : null;
    if (!entry || entry.isSidechain) continue;
    if (entry.type === "system" && entry.subtype === "compact_boundary") {
      steps = [];
      open.clear();
    }
    const at = Date.parse(entry.timestamp ?? "");
    const content = entry.message?.content;
    if (!Number.isFinite(at) || content === undefined) continue;
    if (entry.isCompactSummary) {
      steps.push({ at, text: textOf(content) });
      continue;
    }
    if (typeof content === "string") continue;
    for (const block of content) {
      if (entry.type === "assistant" && block.type === "text" && block.text?.trim())
        steps.push({ at, text: block.text.trim() });
      if (entry.type === "assistant" && block.type === "tool_use" && block.id && block.name) {
        const step = { at, tool: block.name.split("__").at(-1)!, input: JSON.stringify(block.input ?? {}), text: "" };
        steps.push(step);
        open.set(block.id, step);
      }
      if (entry.type === "user" && block.type === "tool_result" && block.tool_use_id) {
        const step = open.get(block.tool_use_id);
        if (step) step.text = textOf(block.content);
      }
    }
  }
  return steps;
}
