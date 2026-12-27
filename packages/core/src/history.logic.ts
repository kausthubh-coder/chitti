import { approvalOrigin } from "./approval.logic.ts";
import { appName as brandName, toolkitOf } from "./brands.ts";
import { routineOf } from "./origin.logic.ts";
import { pluginOfApp } from "./phone.logic.ts";
import { chittiPluginOfApp } from "./plugins.logic.ts";
import type { ApprovalRecord, AppState, ToolUse } from "./protocol.ts";
import { dayWord } from "./routineView.logic.ts";
import { whyAllowed } from "./settled.logic.ts";

export type HistoryEntry = {
  key: string;
  botId: string;
  at: number;
  title: string;
  result: string;
  bad: boolean;
  record: ApprovalRecord | null;
  use: ToolUse | null;
};

const OUTCOMES: Record<ToolUse["outcome"], string> = {
  allowed: "Without asking",
  approved: "You said yes",
  declined: "You said no",
  refused: "Not allowed",
  failed: "It didn't work",
};

const VERBS: Record<string, string> = {
  get: "Read",
  fetch: "Read",
  read: "Read",
  list: "Look at",
  search: "Search",
  find: "Find",
  create: "Create",
  insert: "Add",
  add: "Add",
  update: "Change",
  modify: "Change",
  patch: "Change",
  send: "Send",
  trash: "Delete",
  delete: "Delete",
  set: "Set",
  cancel: "Cancel",
  sync: "Sync",
};

function toolWords({ app, tool }: Pick<ToolUse, "app" | "tool">): string[] {
  const names = tool
    .split("/")
    .at(-1)!
    .toLowerCase()
    .split(/[_.\s]+/)
    .filter(Boolean);
  const own = app
    .split(".")
    .at(-1)!
    .replace(/[^a-z]/g, "");
  return names.length > 1 && (names[0] === own || names[0] === toolkitOf(app)) ? names.slice(1) : names;
}

export function toolTitle(use: Pick<ToolUse, "app" | "tool">): string {
  const words = toolWords(use);
  const at = words.findIndex((word) => VERBS[word]);
  const text =
    at === 0 && words.length > 1
      ? [VERBS[words[0]!], ...words.slice(1)].join(" ")
      : at > 0 && at === words.length - 1
        ? `${VERBS[words[at]!]} ${words[at - 1]}`
        : words.join(" ");
  return `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}`;
}

export function titleOf(use: Pick<ToolUse, "app" | "tool" | "subject">): string {
  if (!use.subject) return toolTitle(use);
  if (!/^\d+ [a-z ]+$/.test(use.subject)) return `${toolTitle(use)}: ${use.subject}`;
  const verb = VERBS[toolWords(use).find((word) => VERBS[word]) ?? "list"]!;
  return `${verb === "Search" ? "Find" : verb} ${use.subject}`;
}

const appName = (app: string) => pluginOfApp(app)?.name ?? chittiPluginOfApp(app)?.name ?? brandName(app);

const answerLine = ({ card, result, via }: ApprovalRecord) => {
  if (via === "chitti" && result === "approved") return whyAllowed(card);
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
      use: null,
    })),
    ...uses
      .filter(({ outcome }) => outcome !== "approved" && outcome !== "declined")
      .map((use) => ({
        key: use.id,
        botId: use.botId,
        at: use.at,
        title: titleOf(use),
        result: `${appName(use.app)} · ${OUTCOMES[use.outcome]}`,
        bad: use.outcome === "failed",
        record: null,
        use,
      })),
  ].sort((a, b) => b.at - a.at);
}

export type Start = { text: string; routine: { id: string; botId: string } | null; itemId?: string };

export function startOf({ origin, messageId }: ToolUse, state: AppState): Start | null {
  if (!origin) return null;
  const routine = state.routines[routineOf(origin) ?? ""];
  const itemId = origin.type === "card" ? origin.cardId : messageId;
  return {
    text: approvalOrigin(origin, state) ?? "Started by you in the chat",
    routine: routine ? { id: routine.id, botId: routine.botId } : null,
    ...(itemId ? { itemId } : {}),
  };
}

export function historyByDay(entries: readonly HistoryEntry[], now: number): [string, HistoryEntry[]][] {
  const days = new Map<string, HistoryEntry[]>();
  for (const entry of entries) {
    const day = dayWord(entry.at, now);
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  return [...days];
}
