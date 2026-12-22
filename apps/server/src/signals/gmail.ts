import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Signal } from "@chitti/core/protocol";
import { gmailSignal, watchedGmailAccounts } from "@chitti/core/signals.logic";
import { z } from "zod";
import type { Accounts } from "../connections/accounts.ts";
import type { EventLog } from "../events/eventLog.ts";

export const GMAIL_EVERY_MS = 3 * 60_000;
const OVERLAP_S = 60;
const LISTED = 25;
const IDS_KEPT = 200;

type Cursor = { after: number; ids: string[] };

const Mail = z.object({
  messageId: z.string(),
  messageTimestamp: z.union([z.number(), z.string()]),
  sender: z.string().nullish(),
  subject: z.string().nullish(),
  preview: z.union([z.string(), z.object({ body: z.string().nullish() }).transform(({ body }) => body)]).nullish(),
});
const Page = z.object({ messages: z.array(Mail).default([]), nextPageToken: z.string().nullish() });

export type GmailWatchDeps = {
  log: EventLog;
  accounts: Accounts | null;
  home: string;
  receive: (signal: Signal) => unknown;
  report?: (line: string) => void;
  now?: () => number;
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };

const plain = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name: string) => ENTITIES[name] ?? "");

export function createGmailWatch(deps: GmailWatchDeps) {
  const now = deps.now ?? Date.now;
  const file = join(deps.home, "signals", "gmail.json");
  const reported = new Map<string, string>();
  let checking: Promise<void> | null = null;

  const load = (): Record<string, Cursor> =>
    existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, Cursor>) : {};

  function save(cursors: Record<string, Cursor>) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(cursors, null, 2));
  }

  function problem(account: string, line: string | null) {
    if (line === null) {
      reported.delete(account);
      return;
    }
    if (reported.get(account) === line) return;
    reported.set(account, line);
    deps.report?.(`watching gmail/${account}: ${line}`);
  }

  async function checkAccount(accounts: Accounts, account: string) {
    const cursors = load();
    const cursor = cursors[account];
    if (!cursor) {
      save({ ...cursors, [account]: { after: now(), ids: [] } });
      return;
    }
    const listed = new Map<string, z.infer<typeof Mail>>();
    const tokens = new Set<string>();
    let pageToken: string | null | undefined;
    do {
      const result = await accounts.call(`gmail/${account}/GMAIL_FETCH_EMAILS`, {
        user_id: "me",
        max_results: LISTED,
        include_payload: false,
        query: `after:${Math.floor(cursor.after / 1000) - OVERLAP_S} -in:sent -in:drafts -in:chats`,
        ...(pageToken ? { page_token: pageToken } : {}),
      });
      if (result.isError) throw new Error("Composio couldn't read new Gmail messages.");
      const page = Page.parse(result.structuredResult);
      for (const mail of page.messages) listed.set(mail.messageId, mail);
      pageToken = page.nextPageToken;
      if (pageToken) {
        if (tokens.has(pageToken)) throw new Error("Gmail returned a repeated page token.");
        tokens.add(pageToken);
      }
    } while (pageToken);
    const fresh = [...listed.values()].filter(({ messageId }) => !cursor.ids.includes(messageId));
    let after = cursor.after;
    const ids = [...cursor.ids];
    for (const mail of fresh.reverse()) {
      const id = mail.messageId;
      const numeric = Number(mail.messageTimestamp);
      const at = Number.isFinite(numeric)
        ? numeric < 1e12
          ? numeric * 1000
          : numeric
        : Date.parse(String(mail.messageTimestamp));
      ids.push(id);
      if (!(at > cursor.after)) continue;
      after = Math.max(after, at);
      deps.receive(
        gmailSignal(account, {
          id,
          from: mail.sender ?? "",
          subject: mail.subject ?? "",
          snippet: plain(mail.preview ?? ""),
          at,
        }),
      );
    }
    save({ ...load(), [account]: { after, ids: ids.slice(-IDS_KEPT) } });
  }

  async function checkAll() {
    const accounts = deps.accounts;
    const watched = watchedGmailAccounts(deps.log.state());
    if (!accounts || !watched.length) return;
    const connections = await accounts.connections(["gmail"]);
    for (const account of watched) {
      const c = connections.find((c) => c.integration === "gmail" && c.name === account);
      if (!c) {
        problem(account, "that account isn't connected in Composio");
        continue;
      }
      try {
        await checkAccount(accounts, account);
        problem(account, null);
      } catch (error) {
        problem(account, error instanceof Error ? error.message : String(error));
      }
    }
  }

  return {
    check(): Promise<void> {
      checking ??= checkAll()
        .catch((error) => deps.report?.(`watching gmail failed: ${error instanceof Error ? error.message : error}`))
        .finally(() => {
          checking = null;
        });
      return checking;
    },
  };
}
