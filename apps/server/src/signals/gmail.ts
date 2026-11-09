import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Signal } from "@chitti/core/protocol";
import { gmailSignal, watchedGmailAccounts } from "@chitti/core/signals.logic";
import { appKeyFor } from "../connections/catalog.logic.ts";
import type { CallResult, Executor } from "../connections/executor.ts";
import type { EventLog } from "../events/eventLog.ts";

export const GMAIL_EVERY_MS = 3 * 60_000;
const OVERLAP_S = 60;
const LISTED = 25;
const IDS_KEPT = 200;

type Cursor = { after: number; ids: string[] };

type Listed = { messages?: { id: string }[]; nextPageToken?: string };
type Mail = {
  id: string;
  internalDate?: string;
  snippet?: string;
  payload?: { headers?: { name: string; value: string }[] };
};

export type GmailWatchDeps = {
  log: EventLog;
  executor: Executor | null;
  home: string;
  receive: (signal: Signal) => unknown;
  report?: (line: string) => void;
  now?: () => number;
};

export function unwrapCall(result: CallResult): unknown {
  if (result.isError) throw new Error(result.text.slice(0, 300));
  const body = JSON.parse(result.text) as { ok?: boolean; data?: unknown; error?: { code?: string; message?: string } };
  if (body.ok === false) throw new Error(body.error?.message ?? body.error?.code ?? "Executor call failed");
  return body.ok === true && "data" in body ? body.data : body;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " };

const plain = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, name: string) => ENTITIES[name] ?? "");

const header = (mail: Mail, name: string) =>
  mail.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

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

  async function checkAccount(executor: Executor, base: string, account: string) {
    const cursors = load();
    const cursor = cursors[account];
    if (!cursor) {
      save({ ...cursors, [account]: { after: now(), ids: [] } });
      return;
    }
    const listed: string[] = [];
    let pageToken: string | undefined;
    do {
      const page = (await unwrapCall(
        await executor.call(`${base}.messages.list`, {
          userId: "me",
          maxResults: LISTED,
          q: `after:${Math.floor(cursor.after / 1000) - OVERLAP_S} -in:sent -in:drafts -in:chats`,
          ...(pageToken ? { pageToken } : {}),
        }),
      )) as Listed;
      listed.push(...(page.messages ?? []).map((m) => m.id));
      pageToken = page.nextPageToken;
    } while (pageToken);
    const fresh = listed.filter((id) => !cursor.ids.includes(id));
    let after = cursor.after;
    const ids = [...cursor.ids];
    for (const id of fresh.reverse()) {
      const mail = unwrapCall(
        await executor.call(`${base}.messages.get`, {
          userId: "me",
          id,
          format: "metadata",
          metadataHeaders: ["From", "Subject"],
        }),
      ) as Mail;
      ids.push(id);
      const at = Number(mail.internalDate ?? 0);
      if (!(at > cursor.after)) continue;
      after = Math.max(after, at);
      deps.receive(
        gmailSignal(account, {
          id,
          from: header(mail, "From"),
          subject: header(mail, "Subject"),
          snippet: plain(mail.snippet ?? ""),
          at,
        }),
      );
    }
    save({ ...load(), [account]: { after, ids: ids.slice(-IDS_KEPT) } });
  }

  async function checkAll() {
    const executor = deps.executor;
    const accounts = watchedGmailAccounts(deps.log.state());
    if (!executor || !accounts.length) return;
    const connections = await executor.connections();
    for (const account of accounts) {
      const c = connections.find((c) => appKeyFor(c.integration) === "gmail" && c.name === account);
      if (!c) {
        problem(account, "that account isn't connected in Executor");
        continue;
      }
      try {
        await checkAccount(executor, `${c.integration}.${c.owner}.${c.name}.gmail.users`, account);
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
