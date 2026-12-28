import { canUse } from "@chitti/core/access.logic";
import type { RunOrigin } from "@chitti/core/protocol";
import type { Permissions } from "../approvals/permissions.ts";
import type { Accounts, Connection } from "../connections/accounts.ts";
import type { EventLog } from "../events/eventLog.ts";
import { type CodePage, sameMailbox } from "./codePage.logic.ts";
import {
  counts,
  type Found,
  judge,
  Mail,
  MailPage,
  type NoCode,
  needsGmailsCheck,
  type Starts,
  type Why,
} from "./emailedCode.logic.ts";

const WAIT_MS = 30_000;
const EVERY_MS = 5_000;
const BOX_EVERY_MS = 15_000;
const LONG_WAIT_MS = 10 * 60_000;
const LONG_WAIT_EVERY_MS = 2 * 60_000;
const LISTED = 10;
const PAGES = 5;
const LOOK_BACK_S = 15 * 60;
const ABOUT_A_CODE = "{code codes passcode otp pin}";

const lookFrom = (at: number) => Math.floor(at / 1000) - LOOK_BACK_S;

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

type Search = {
  botId: string;
  page: CodePage;
  starts: Starts;
  origin: RunOrigin;
  signal: AbortSignal;
  whileHeIsAsked?: true;
};
export type EmailedCode = (search: Search) => Promise<{ code: string } | NoCode | null>;

export function emailedCode(deps: {
  log: EventLog;
  permissions: Permissions;
  accounts: Accounts | null;
  waitMs?: number;
  everyMs?: number;
  boxEveryMs?: number;
  report?: (line: string) => void;
}): EmailedCode {
  const { log, permissions, accounts } = deps;

  function mayRead(botId: string, account: string, origin: RunOrigin) {
    const { says, judge } = permissions.now({ botId, kinds: ["read"], place: { app: "gmail", account }, origin });
    return canUse(log.state().bots[botId]?.bot.apps ?? [], "gmail", account) && says === "does" && !judge.length;
  }

  const stillAllowed =
    (mailbox: Connection, { botId, origin }: Search) =>
    (account: Connection) => {
      if (account.id !== mailbox.id || !mayRead(botId, mailbox.name, origin)) throw new Error("No access");
    };

  async function openedMail(mailbox: Connection, search: Search, messageId: string): Promise<Mail | null> {
    const result = await accounts!.call(
      `gmail/${mailbox.name}/GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID`,
      { user_id: "me", message_id: messageId, format: "metadata" },
      search.signal,
      stillAllowed(mailbox, search),
    );
    return (!result.isError && Mail.safeParse(result.structuredResult).data) || null;
  }

  function withGmailsCheck(mailbox: Connection, search: Search, mails: Mail[], opened: Map<string, Mail>) {
    return Promise.all(
      mails.map(async (mail) => {
        if (!mail.messageId || !needsGmailsCheck(mail, search.page)) return mail;
        const key = `${mailbox.id}/${mail.messageId}`;
        const whole = opened.get(key) ?? (await openedMail(mailbox, search, mail.messageId).catch(() => null));
        if (!whole?.payload?.headers) return mail;
        opened.set(key, whole);
        return { ...mail, payload: { ...mail.payload, headers: whole.payload.headers } };
      }),
    );
  }

  async function mailsIn(
    mailbox: Connection,
    search: Search,
    query: string,
  ): Promise<{ mails: Mail[]; all: boolean } | null> {
    const mails: Mail[] = [];
    let pageToken: string | null | undefined;
    for (let page = 0; page < PAGES; page++) {
      const result = await accounts!.call(
        `gmail/${mailbox.name}/GMAIL_FETCH_EMAILS`,
        {
          user_id: "me",
          max_results: LISTED,
          verbose: true,
          include_payload: true,
          query: `${query} -in:sent -in:drafts -in:chats`,
          ...(pageToken ? { page_token: pageToken } : {}),
        },
        search.signal,
        stillAllowed(mailbox, search),
      );
      if (result.isError || result.providerError) return null;
      const read = MailPage.safeParse(result.structuredResult).data;
      if (!read) return null;
      mails.push(...read.messages);
      pageToken = read.nextPageToken;
      if (!pageToken) return { mails, all: true };
    }
    return { mails, all: false };
  }

  const recentMail = async (mailbox: Connection, search: Search, longWait: boolean) => {
    const query = `after:${lookFrom(search.starts.recent)}${longWait ? ` ${ABOUT_A_CODE}` : ""}`;
    const read = await mailsIn(mailbox, search, query);
    return read?.all ? read.mails : null;
  };

  async function earlierMail(mailbox: Connection, search: Search) {
    const { opened, recent } = search.starts;
    if (opened >= recent) return [];
    const query = `after:${lookFrom(opened)} before:${lookFrom(recent)} ${ABOUT_A_CODE}`;
    return (await mailsIn(mailbox, search, query))?.mails ?? null;
  }

  function used(botId: string, mailbox: Connection) {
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

  return async (search) => {
    const { botId, page, starts, origin, signal, whileHeIsAsked } = search;
    if (!accounts || !(log.state().bots[botId]?.bot.apps ?? []).some((app) => app.split("/")[0] === "gmail"))
      return null;
    const until = whileHeIsAsked ? Number.POSITIVE_INFINITY : Date.now() + (deps.waitMs ?? WAIT_MS);
    const every = whileHeIsAsked ? (deps.boxEveryMs ?? BOX_EVERY_MS) : (deps.everyMs ?? EVERY_MS);
    const long = Date.now() + LONG_WAIT_MS;
    const none = (why: Why, mails: Mail[] = [], from: string[] = []): NoCode => {
      if (!whileHeIsAsked && !signal.aborted)
        deps.report?.(
          `${new Date().toISOString()} emailed_code bot=${botId} host=${page.host} outcome=${why} page_opened=${new Date(starts.opened).toISOString()} wants=${page.length ?? `up to ${page.upTo}`}${page.digits ? " digits" : ""} ${counts(mails, page, starts)}`,
        );
      return { why, from };
    };
    if (whileHeIsAsked) await nextLook(every, signal);
    const connected = (await accounts.connections(["gmail"], signal).catch(() => [])).filter(
      (entry) => entry.integration === "gmail" && entry.lastHealth.status === "active",
    );
    const named = connected.filter(({ identityLabel }) =>
      page.sentTo && identityLabel?.includes("@") ? sameMailbox(identityLabel, page.sentTo) : true,
    );
    if (connected.length && !named.length) return none("other_mailbox");
    const looked = new Set<string>();
    const earlier = new Map<string, Mail[]>();
    const opened = new Map<string, Mail>();
    let unsure: string | null = null;
    while (!signal.aborted) {
      const longWait = Date.now() > long;
      const readable = named.filter(({ name }) => mayRead(botId, name, origin));
      if (!readable.length) return none("no_mailbox");
      const mails: Mail[] = [];
      let missed = false;
      for (const mailbox of readable) {
        if (!looked.has(mailbox.id)) {
          looked.add(mailbox.id);
          used(botId, mailbox);
        }
        const recent = await recentMail(mailbox, search, longWait).catch(() => null);
        const before = earlier.get(mailbox.id) ?? (recent && (await earlierMail(mailbox, search).catch(() => null)));
        missed = !recent || !before;
        if (!recent || !before) break;
        if (!mayRead(botId, mailbox.name, origin)) return none("no_mailbox");
        earlier.set(mailbox.id, before);
        mails.push(...(await withGmailsCheck(mailbox, search, [...recent, ...before], opened)));
      }
      const found: Found | NoCode = missed ? { why: "unreadable", from: [] } : judge(mails, page, starts);
      if ("code" in found && (found.sure || found.code === unsure)) return { code: found.code };
      unsure = "code" in found ? found.code : null;
      const settled = "why" in found && ["several_codes", "unclear"].includes(found.why);
      const stop = settled || (missed && !whileHeIsAsked);
      if (stop || Date.now() + every > until)
        return "why" in found ? none(found.why, mails, found.from) : none("no_mail", mails);
      await nextLook(longWait ? LONG_WAIT_EVERY_MS : every, signal);
    }
    return null;
  };
}
