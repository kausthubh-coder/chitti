import { asksForTypedAnswer } from "@chitti/core/cards.logic";
import { isTalk, type Unsent } from "@chitti/core/chat.logic";
import { type ChittiClient, randomId } from "@chitti/core/client";
import { looksSecret } from "@chitti/core/phone.logic";
import type { AppState, Command, Receipt } from "@chitti/core/protocol";
import { z } from "zod";
import { loadPending, type Message, savePending } from "./deliveryStorage";
import { clearDrafts, type Draft, type DraftStore, draftFor, forgetChatRecovery } from "./drafts";

const owner = z.object({ user: z.string().min(1), deviceId: z.string().optional(), ledgerId: z.string().min(1) });
export type Delivery = {
  message: Message;
  status: Unsent["status"];
  onlyHere?: boolean;
  error?: string;
  finish?: (result: Receipt | null) => void;
  timer?: ReturnType<typeof setTimeout>;
};

function chat(botId: string, draft: Draft): Extract<Command, { type: "chat.send" }> {
  const { text, files, reply } = draft;
  return {
    type: "chat.send",
    botId,
    text: text.trim(),
    ...(files.length ? { attachments: files.map(({ path }) => ({ path })) } : {}),
    ...(reply ? { replyTo: reply.quote.id } : {}),
    ...(reply?.selection ? { quoteText: reply.quote.text } : {}),
  };
}

function privateMessage(state: AppState, botId: string, draft: Draft) {
  const bot = state.bots[botId];
  if (!bot || bot.call?.status === "live") return true;
  if (draft.reply) {
    const parent = bot.items.find((item) => item.id === draft.reply?.quote.id);
    if (!isTalk(parent) || parent.privateToChat) return true;
  }
  if (
    Object.values(state.cards).some(
      (c) =>
        c.botId === botId &&
        c.status === "open" &&
        (asksForTypedAnswer(c.card) ||
          c.type.startsWith("login") ||
          (c.card.type === "blocked" && c.card.signIn) ||
          c.type === "approval" ||
          c.type === "webhook-secret"),
    )
  )
    return true;
  if (draft.files.some((file) => looksSecret([file.name, file.source, file.path].join(" ")))) return true;
  const text = [draft.text, draft.reply?.quote.text].join("\n");
  return (
    looksSecret(text) || /\b(?:secret|cvv|cvc|ssn|bearer|api[-_ ]?key)\b|\b\d{6,8}\b|(?:\d[ -]?){13,19}\b/i.test(text)
  );
}

export function createDelivery(
  client: Pick<ChittiClient, "getSnapshot" | "sendChatOnce" | "forgetChatSend">,
  signedOut: () => void,
) {
  let scope: string | undefined;
  let connected = false;
  let generation = 0;
  let starting: Promise<void> | undefined;
  const rows = new Map<string, Delivery>();
  const listeners = new Set<() => void>();
  let sessionError = false;
  let visible: { rows: Delivery[]; sessionError: boolean } = { rows: [], sessionError };
  const publish = () => {
    visible = { rows: [...rows.values()].map((row) => ({ ...row })), sessionError };
    for (const listener of listeners) listener();
  };
  const current = (row: Delivery) => {
    const { botId, createdAt, createdSeq } = row.message;
    const bot = client.getSnapshot().state.bots[botId];
    return bot?.bot.createdAt === createdAt && bot.createdSeq === createdSeq && rows.get(row.message.id) === row;
  };
  const persist = () =>
    scope !== undefined &&
    savePending(
      scope,
      [...rows.values()].filter((row) => !row.onlyHere).map((row) => row.message),
    );
  const finish = (row: Delivery, result: Receipt | null) => {
    clearTimeout(row.timer);
    row.finish?.(result);
    row.finish = undefined;
  };
  const remove = (row: Delivery, result: Receipt | null = null) => {
    finish(row, result);
    rows.delete(row.message.id);
    client.forgetChatSend(row.message.id);
    persist();
    publish();
  };
  function reset() {
    generation++;
    starting = undefined;
    connected = false;
    scope = undefined;
    sessionError = false;
    for (const row of rows.values()) {
      finish(row, null);
      client.forgetChatSend(row.message.id);
    }
    rows.clear();
    clearDrafts();
    forgetChatRecovery();
    publish();
  }
  const settle = (row: Delivery, result: Receipt) => {
    if (!current(row) || result.commandId !== row.message.id) return;
    if (result.ok || row.finish) remove(row, result);
    else {
      client.forgetChatSend(row.message.id);
      clearTimeout(row.timer);
      row.status = "rejected";
      row.error = result.error;
      publish();
    }
  };
  async function read(path: string) {
    const active = generation;
    const response = await fetch(path, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000) });
    if (active !== generation) throw new Error("Connection changed.");
    if (response.status === 401 || response.status === 403) {
      reset();
      signedOut();
    }
    return response;
  }
  async function identity() {
    const response = await read("/api/me?recovery=1");
    if (!response.ok) throw new Error("Check this device again.");
    return JSON.stringify(owner.parse(await response.json()));
  }
  async function check(row: Delivery, retry = false) {
    if (!connected || !current(row) || row.status === "checking") return;
    const active = generation;
    const { id } = row.message;
    row.status = "checking";
    publish();
    try {
      if (retry) {
        const viewer = await identity();
        if (active !== generation || !current(row)) return;
        if (viewer !== scope) {
          reset();
          signedOut();
          return;
        }
      }
      const response = await read(`/api/commands/${id}/receipt`);
      const receipt = response.ok ? await response.json() : null;
      if (active !== generation || !current(row) || row.status !== "checking") return;
      if (response.status === 404) {
        if (retry) return dispatch(row, true);
        row.status = "missing";
      } else if (
        receipt?.commandId === id &&
        (receipt.ok === true || (receipt.ok === false && typeof receipt.error === "string"))
      ) {
        return settle(row, receipt);
      } else row.status = "unknown";
    } catch {
      if (active !== generation || !current(row) || row.status !== "checking") return;
      row.status = "unknown";
    }
    finish(row, null);
    publish();
  }
  async function dispatch(row: Delivery, retry = false) {
    if (!connected || !current(row)) return;
    const active = generation;
    const { id, botId, draft } = row.message;
    row.status = "sending";
    clearTimeout(row.timer);
    row.timer = setTimeout(() => void check(row), 10_000);
    publish();
    const receipt = await client.sendChatOnce(id, chat(botId, draft), retry).catch(() => null);
    if (receipt) settle(row, receipt);
    else if (active === generation && current(row) && row.status === "sending") void check(row);
  }
  function disconnect() {
    generation++;
    starting = undefined;
    connected = false;
    for (const row of rows.values()) {
      clearTimeout(row.timer);
      if (row.status === "checking") row.status = "unknown";
    }
    publish();
  }
  function connect() {
    if (!starting) {
      const task = sync().finally(() => {
        if (starting === task) starting = undefined;
      });
      starting = task;
    }
    return starting;
  }
  async function sync() {
    const active = ++generation;
    try {
      const viewer = await identity();
      if (active !== generation) return;
      if (scope && scope !== viewer) {
        reset();
        signedOut();
        return;
      }
      if (!scope) {
        for (const record of loadPending(viewer)) rows.set(record.id, { message: record, status: "unknown" });
        scope = viewer;
      }
      if (sessionError) {
        sessionError = false;
        publish();
      }
      connected = true;
      for (const row of rows.values()) {
        if (!current(row)) remove(row);
        else if (row.status === "sending") void dispatch(row);
        else if (row.status !== "rejected") void check(row);
      }
    } catch {
      if (active !== generation) return;
      connected = false;
      sessionError = true;
      for (const row of rows.values()) {
        finish(row, null);
        row.status = "unknown";
      }
      publish();
    }
  }
  return {
    connect,
    disconnect,
    reset,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    read: () => visible,
    async send(botId: string, draft: DraftStore) {
      const { current: sent, uploading } = draft.read();
      if (uploading || (!sent.text.trim() && !sent.files.length)) return;
      if (starting) {
        await starting;
        if (draft.read().current !== sent || draft.read().uploading) return;
      }
      const { state, status } = client.getSnapshot();
      const bot = state.bots[botId];
      if (!bot || draftFor(bot.bot) !== draft) return;
      const onlyHere = privateMessage(state, botId, sent);
      if (!onlyHere && (!scope || (!connected && status === "online"))) {
        draft.notice("Can’t save this message yet. Nothing was sent.");
        return;
      }
      const id = randomId();
      const result = Promise.withResolvers<Receipt | null>();
      const row: Delivery = {
        message: {
          id,
          botId,
          createdAt: bot.bot.createdAt,
          createdSeq: bot.createdSeq,
          draft: {
            ...sent,
            files: sent.files.map(({ path, name, source }) => ({ path, name, source, preview: null })),
          },
        },
        status: "sending",
        onlyHere,
        finish: result.resolve,
      };
      rows.set(id, row);
      if (!onlyHere && !persist()) {
        rows.delete(id);
        draft.notice("Couldn’t save this message in this tab. Nothing was sent.");
        return;
      }
      return draft.send(() => {
        void dispatch(row);
        return result.promise;
      });
    },
    check(id: string) {
      if (!connected) return connect();
      const row = rows.get(id);
      return row && check(row, row.status === "missing");
    },
    review(id: string, draft: DraftStore) {
      const row = rows.get(id);
      if (!row || !current(row) || row.status !== "rejected" || draft.read().uploading) return;
      draft.review(row.message.draft);
      if (row.error) draft.notice(row.error);
      remove(row);
    },
    discard(id: string) {
      const row = rows.get(id);
      if (row) remove(row);
    },
  };
}
