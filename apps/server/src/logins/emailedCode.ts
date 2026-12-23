import { canUse } from "@chitti/core/access.logic";
import type { RunOrigin } from "@chitti/core/protocol";
import type { Permissions } from "../approvals/permissions.ts";
import type { Accounts, Connection } from "../connections/accounts.ts";
import type { EventLog } from "../events/eventLog.ts";
import { codeFrom, type Mail, MailPage, sendersFor } from "./emailedCode.logic.ts";

const WAIT_MS = 30_000;
const EVERY_MS = 5_000;
const LISTED = 3;

const nextLook = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done, { once: true });
  });

export type EmailedCode = ReturnType<typeof emailedCode>;

export function emailedCode(deps: {
  log: EventLog;
  permissions: Permissions;
  accounts: Accounts | null;
  waitMs?: number;
  everyMs?: number;
}) {
  const { log, permissions, accounts } = deps;

  function mayRead(botId: string, account: string, origin: RunOrigin) {
    const { says, judge } = permissions.now({ botId, kinds: ["read"], place: { app: "gmail", account }, origin });
    return canUse(log.state().bots[botId]?.bot.apps ?? [], "gmail", account) && says === "does" && !judge.length;
  }

  async function mailSince(
    mailbox: Connection,
    botId: string,
    site: string,
    since: number,
    origin: RunOrigin,
    signal: AbortSignal,
  ) {
    const senders = sendersFor(site);
    const result = await accounts!.call(
      `gmail/${mailbox.name}/GMAIL_FETCH_EMAILS`,
      {
        user_id: "me",
        max_results: LISTED,
        verbose: true,
        include_payload: true,
        query: `${senders.length > 1 ? `from:(${senders.join(" OR ")})` : `from:${senders[0]}`} after:${Math.floor(since / 1000) - 1} -in:sent -in:drafts -in:chats`,
      },
      signal,
      (account) => {
        if (account.id !== mailbox.id || !mayRead(botId, mailbox.name, origin)) throw new Error("No access");
      },
    );
    if (result.isError || result.providerError) return null;
    const page = MailPage.safeParse(result.structuredResult);
    return page.success && !page.data.nextPageToken ? page.data.messages : null;
  }

  return async (
    botId: string,
    site: string,
    since: number,
    origin: RunOrigin,
    signal: AbortSignal,
  ): Promise<string | null> => {
    if (!accounts || !(log.state().bots[botId]?.bot.apps ?? []).some((app) => app.split("/")[0] === "gmail"))
      return null;
    const until = Date.now() + (deps.waitMs ?? WAIT_MS);
    const mailboxes = (await accounts.connections(["gmail"], signal).catch(() => [])).filter(
      (entry) => entry.integration === "gmail" && entry.lastHealth.status === "active",
    );
    const looked = new Set<string>();
    while (!signal.aborted) {
      const readable = mailboxes.filter(({ name }) => mayRead(botId, name, origin));
      if (!readable.length) return null;
      const mails: Mail[] = [];
      for (const mailbox of readable) {
        if (!looked.has(mailbox.id)) {
          looked.add(mailbox.id);
          log.append({
            type: "tool.used",
            use: {
              id: crypto.randomUUID(),
              botId,
              app: "gmail",
              tool: `gmail/${mailbox.name}/GMAIL_FETCH_EMAILS`,
              outcome: "allowed",
              at: Date.now(),
            },
          });
        }
        const read = await mailSince(mailbox, botId, site, since, origin, signal).catch(() => null);
        if (!read) return null;
        if (!mayRead(botId, mailbox.name, origin)) return null;
        mails.push(...read);
      }
      const code = codeFrom(mails, site, since);
      if (code === "unsure") return null;
      if (code !== "none") return code;
      if (Date.now() + (deps.everyMs ?? EVERY_MS) > until) return null;
      await nextLook(deps.everyMs ?? EVERY_MS, signal);
    }
    return null;
  };
}
