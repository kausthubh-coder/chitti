import type { PastStep } from "../harness.ts";

type Turn = { startedAt?: number | null; items?: Record<string, unknown>[] };

function resultText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  const content = (value as { content?: { type?: string; text?: string }[] }).content;
  return Array.isArray(content)
    ? content.map((part) => part.text ?? `[${part.type ?? "data"}]`).join("\n")
    : JSON.stringify(value);
}

export function codexHistory(turns: readonly Turn[]): PastStep[] {
  return turns.flatMap((turn) =>
    (turn.items ?? []).flatMap((item): PastStep[] => {
      const at = Number(item.startedAtMs ?? item.completedAtMs ?? (turn.startedAt ?? 0) * 1000);
      switch (item.type) {
        case "agentMessage":
          return String(item.text ?? "").trim() ? [{ at, text: String(item.text).trim() }] : [];
        case "commandExecution":
          return [{ at, tool: "Bash", input: String(item.command ?? ""), text: resultText(item.aggregatedOutput) }];
        case "mcpToolCall":
          return [
            {
              at,
              tool: String(item.tool),
              input: JSON.stringify(item.arguments ?? {}),
              text: resultText(item.error ?? item.result),
            },
          ];
        case "fileChange":
          return [
            {
              at,
              tool: "Edit",
              input: (item.changes as { path?: string }[] | undefined)?.map((c) => c.path).join(", ") ?? "",
              text: String(item.status ?? ""),
            },
          ];
        default:
          return [];
      }
    }),
  );
}
