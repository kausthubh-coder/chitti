import { APP_NAMES } from "./brands.ts";
import { pluginOfApp } from "./phone.logic.ts";
import { chittiPluginOfApp } from "./plugins.logic.ts";
import type { ApprovalRecord, ToolUse } from "./protocol.ts";

export type HistoryEntry = {
  key: string;
  botId: string;
  at: number;
  title: string;
  result: string;
  bad: boolean;
  record: ApprovalRecord | null;
};

const OUTCOMES: Record<ToolUse["outcome"], string> = {
  allowed: "Without asking",
  approved: "You said yes",
  declined: "You said no",
  refused: "Not allowed",
  failed: "It didn't work",
};

export function toolTitle({ app, tool }: Pick<ToolUse, "app" | "tool">): string {
  const name = tool.split("/").at(-1)!;
  const [first = "", ...rest] = name
    .toLowerCase()
    .split(/[_.\s]+/)
    .filter(Boolean);
  const words =
    rest.length &&
    app
      .split(".")
      .at(-1)!
      .replace(/[^a-z]/g, "") === first
      ? rest
      : [first, ...rest];
  const text = words.join(" ");
  return `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}`;
}

const appName = (app: string) => pluginOfApp(app)?.name ?? chittiPluginOfApp(app)?.name ?? APP_NAMES[app] ?? app;

const answerLine = ({ result, via }: ApprovalRecord) => {
  if (via === "chitti" && result === "approved") return "You said yes to this for good";
  const said = result === "approved" ? "You said yes" : "You said no";
  return via === "call" ? `${said} on a call` : via === "notification" ? `${said} from a notification` : said;
};

export function historyEntries(records: readonly ApprovalRecord[], uses: readonly ToolUse[]): HistoryEntry[] {
  return [
    ...records.map((record) => ({
      key: `answer:${record.seq}`,
      botId: record.botId,
      at: record.decidedAt,
      title: record.card.title,
      result: answerLine(record),
      bad: false,
      record,
    })),
    ...uses
      .filter(({ outcome }) => outcome !== "approved" && outcome !== "declined")
      .map((use) => ({
        key: use.id,
        botId: use.botId,
        at: use.at,
        title: toolTitle(use),
        result: `${appName(use.app)} · ${OUTCOMES[use.outcome]}`,
        bad: use.outcome === "failed",
        record: null,
      })),
  ].sort((a, b) => b.at - a.at);
}
