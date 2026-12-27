import { appName as brandName } from "./brands.ts";
import { pluginOfApp } from "./phone.logic.ts";
import { chittiPluginOfApp } from "./plugins.logic.ts";
import type { ApprovalRecord, ToolUse } from "./protocol.ts";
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
};

const ADDRESS_SHOWN = 120;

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
};

export function toolTitle({ app, tool }: Pick<ToolUse, "app" | "tool">): string {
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
  const words = names.length > 1 && names[0] === own ? names.slice(1) : names;
  const at = words.findIndex((word) => VERBS[word]);
  const text =
    at === 0 && words.length > 1
      ? [VERBS[words[0]!], ...words.slice(1)].join(" ")
      : at > 0 && at === words.length - 1
        ? `${VERBS[words[at]!]} ${words[at - 1]}`
        : words.join(" ");
  return `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}`;
}

const appName = (app: string) => pluginOfApp(app)?.name ?? chittiPluginOfApp(app)?.name ?? brandName(app);

const shortAddress = (address: string) => {
  const shown = address.replace(/^https?:\/\/(?:www\.)?|\/$/g, "");
  return shown.length > ADDRESS_SHOWN ? `${shown.slice(0, ADDRESS_SHOWN - 1)}…` : shown;
};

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
    })),
    ...uses
      .filter(({ outcome }) => outcome !== "approved" && outcome !== "declined")
      .map((use) => ({
        key: use.id,
        botId: use.botId,
        at: use.at,
        title: toolTitle(use),
        result: `${use.address ? shortAddress(use.address) : appName(use.app)} · ${OUTCOMES[use.outcome]}`,
        bad: use.outcome === "failed",
        record: null,
      })),
  ].sort((a, b) => b.at - a.at);
}

export function historyByDay(entries: readonly HistoryEntry[], now: number): [string, HistoryEntry[]][] {
  const days = new Map<string, HistoryEntry[]>();
  for (const entry of entries) {
    const day = dayWord(entry.at, now);
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  return [...days];
}
