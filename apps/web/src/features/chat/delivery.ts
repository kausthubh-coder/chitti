import { asksForTypedAnswer } from "@chitti/core/cards.logic";
import { isTalk, type Unsent } from "@chitti/core/chat.logic";
import { type ChittiClient, randomId } from "@chitti/core/client";
import { looksSecret } from "@chitti/core/phone.logic";
import type { AppState, Command, HeardVoice, Receipt } from "@chitti/core/protocol";
import { keepTrying } from "@chitti/core/upload.logic";
import { sendingLine } from "@chitti/core/voiceNote.logic";
import { z } from "zod";
import { loadPending, type Message, savePending } from "./deliveryStorage";
import { clearDrafts, type Draft, type DraftStore, draftFor, forgetChatRecovery } from "./drafts";
import type { Take } from "./voiceTake";

const owner = z.object({ user: z.string().min(1), deviceId: z.string().optional(), ledgerId: z.string().min(1) });
export type Delivery = {
  message: Message;
  status: Unsent["status"];
  onlyHere?: boolean;
  recording?: File | undefined;
  note?: string | undefined;
  error?: string | undefined;
  finish?: (result: Receipt | null) => void;
};

function chat(botId: string, draft: Draft): Extract<Command, { type: "chat.send" }> {
  const { text, files, reply, part, voiceNote } = draft;
  return {
    type: "chat.send",
    botId,
    text: text.trim(),
    ...(files.length ? { attachments: files.map(({ path }) => ({ path })) } : {}),
    ...(voiceNote ? { voiceNote } : {}),
    ...(reply ? { replyTo: reply.quote.id } : {}),
    ...(part ? { part } : {}),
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
          c.type === "login-permission" ||
          c.type === "blocked" ||
          c.type === "approval" ||
          c.type === "webhook-secret"),
    )
  )
    return true;
  if (draft.files.some((file) => looksSecret([file.name, file.source, file.path].join(" ")))) return true;
  const text = [draft.text, draft.reply?.quote.text, draft.part?.text].join("\n");
  return (
    looksSecret(text) || /\b(?:secret|cvv|cvc|ssn|bearer|api[-_ ]?key)\b|\b\d{6,8}\b|(?:\d[ -]?){13,19}\b/i.test(text)
  );
}

export function createDelivery(
  client: Pick<ChittiClient, "getSnapshot" | "sendChatOnce" | "forgetChatSend">,
  signedOut: () => void,
  voice: {
    upload: (botId: string, file: File, onSent: (part: number) => void) => Promise<string>;
    hear: (botId: string, path: string) => Promise<HeardVoice>;
  },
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
    row.finish?.(result);
    row.finish = undefined;
  };
  const releaseSound = (row: Delivery) => {
    if (row.recording && row.message.draft.voiceNote) URL.revokeObjectURL(row.message.draft.voiceNote.path);
    row.recording = undefined;
  };
  const remove = (row: Delivery, result: Receipt | null = null) => {
    finish(row, result);
    releaseSound(row);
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
      releaseSound(row);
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
  async function dispatch(row: Delivery) {
    if (!connected || row.recording || !current(row)) return;
    const { id, botId, draft } = row.message;
    const receipt = await client.sendChatOnce(id, chat(botId, draft)).catch(() => null);
    if (receipt) settle(row, receipt);
  }
  async function sendRecording(row: Delivery) {
    const { recording } = row;
    if (!recording || row.note) return;
    const { botId, draft } = row.message;
    const say = (note: string | undefined) => {
      row.note = note;
      publish();
    };
    say("Sending…");
    try {
      const worthIt = () => connected && current(row);
      const path = await keepTrying(() => voice.upload(botId, recording, (part) => say(sendingLine(part))), worthIt);
      say(sendingLine(1));
      const { words, ms } = await keepTrying(() => voice.hear(botId, path), worthIt);
      if (!current(row)) return;
      releaseSound(row);
      row.message.draft = {
        ...draft,
        text: words,
        files: [{ path, name: recording.name, preview: null }],
        voiceNote: { path, ms, wave: draft.voiceNote?.wave ?? [] },
      };
      row.onlyHere = privateMessage(client.getSnapshot().state, botId, row.message.draft) || !scope;
      if (!row.onlyHere && !persist()) row.onlyHere = true;
    } catch {
      if (!current(row)) return;
      if (connected) {
        row.status = "rejected";
        row.error = "The recording didn't reach the Mac.";
      }
    } finally {
      say(undefined);
    }
    void dispatch(row);
  }
  function disconnect() {
    generation++;
    starting = undefined;
    connected = false;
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
        for (const record of loadPending(viewer)) rows.set(record.id, { message: record, status: "sending" });
        scope = viewer;
      }
      sessionError = false;
      connected = true;
      publish();
      for (const row of rows.values()) {
        if (!current(row)) remove(row);
        else if (row.status === "sending") void (row.recording ? sendRecording(row) : dispatch(row));
      }
    } catch {
      if (active !== generation) return;
      connected = false;
      sessionError = true;
      publish();
    }
  }
  async function send(botId: string, draft: DraftStore): Promise<void> {
    const { current: sent, uploads } = draft.read();
    if (uploads.length) {
      draft.sendWhenAttached(() => void send(botId, draft));
      return;
    }
    if (!sent.text.trim() && !sent.files.length) return;
    if (starting) {
      await starting;
      if (draft.read().current !== sent || draft.read().uploads.length) return;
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
    publish();
    return draft.send(() => {
      void dispatch(row);
      return result.promise;
    });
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
    send,
    sendVoice(botId: string, draft: DraftStore, { file, ms, wave }: Take) {
      const bot = client.getSnapshot().state.bots[botId];
      if (!bot) return;
      const { reply, part } = draft.read().current;
      const row: Delivery = {
        message: {
          id: randomId(),
          botId,
          createdAt: bot.bot.createdAt,
          createdSeq: bot.createdSeq,
          draft: { text: "", files: [], reply, part, voiceNote: { path: URL.createObjectURL(file), ms, wave } },
        },
        status: "sending",
        onlyHere: true,
        recording: file,
      };
      rows.set(row.message.id, row);
      draft.edit({ reply: null, part: undefined });
      void sendRecording(row);
    },
    resend(id: string) {
      const row = rows.get(id);
      if (!row || row.status !== "rejected") return;
      row.status = "sending";
      row.error = undefined;
      void sendRecording(row);
    },
    review(id: string, draft: DraftStore) {
      const row = rows.get(id);
      if (!row || !current(row) || row.status !== "rejected" || draft.read().uploads.length) return;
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
