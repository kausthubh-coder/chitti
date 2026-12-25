import type { Unsent } from "@chitti/core/chat.logic";
import { type Command, type HeardVoice, PagePart, Quote, type Receipt, VoiceNote } from "@chitti/core/protocol";
import { keepTrying } from "@chitti/core/upload.logic";
import { sendingLine } from "@chitti/core/voiceNote.logic";
import { z } from "zod";

export const Recording = z.object({ name: z.string(), uri: z.string() });
export type Recording = z.infer<typeof Recording>;

const Unanswered = z.object({
  id: z.string(),
  mac: z.string(),
  botId: z.string(),
  text: z.string(),
  paths: z.array(z.string()),
  replyTo: Quote.nullable(),
  part: PagePart.optional(),
  voiceNote: VoiceNote.optional(),
  recording: Recording.optional(),
  status: z.enum(["sending", "rejected"]),
  error: z.string().optional(),
}) satisfies z.ZodType<Unsent>;
export type Unanswered = z.infer<typeof Unanswered>;
export type Outgoing = Pick<Unanswered, "botId" | "text" | "paths" | "replyTo" | "part" | "voiceNote" | "recording">;
type ChatSend = Extract<Command, { type: "chat.send" }>;

const command = ({ botId, text, paths, replyTo, part, voiceNote }: Outgoing): ChatSend => ({
  type: "chat.send",
  botId,
  text,
  ...(paths.length ? { attachments: paths.map((path) => ({ path })) } : {}),
  ...(voiceNote ? { voiceNote } : {}),
  ...(replyTo ? { replyTo: replyTo.id } : {}),
  ...(part ? { part } : {}),
});

function restored(saved: string | null): Unanswered[] {
  if (!saved) return [];
  try {
    return z.array(Unanswered).parse(JSON.parse(saved));
  } catch {
    return [];
  }
}

export function createOutbox(phone: {
  saved: string | null;
  save: (rows: string) => void;
  newId: () => string;
  mac: () => string;
  send: (id: string, command: ChatSend) => Promise<Receipt | null>;
  online: () => boolean;
  retryWaits?: number[];
  smallCopy: (recording: Recording) => Promise<Recording>;
  upload: (botId: string, copy: Recording, onSent: (part: number) => void) => Promise<string>;
  hear: (botId: string, path: string) => Promise<HeardVoice>;
  sendOriginal: (botId: string, recording: Recording) => void;
  keepAwake: (id: string, botId: string, note: string) => void;
  rest: (id: string) => void;
}) {
  let rows: readonly Unanswered[] = restored(phone.saved);
  const listeners = new Set<() => void>();
  const change = (next: readonly Unanswered[]) => {
    rows = next;
    for (const listener of listeners) listener();
    phone.save(JSON.stringify(rows));
  };
  const remove = (id: string) => change(rows.filter((row) => row.id !== id));
  const notes = new Map<string, string>();
  const waiting = (id: string) => rows.some((row) => row.id === id);
  async function hearRecording(row: Unanswered, recording: Recording): Promise<Unanswered | null> {
    if (notes.has(row.id)) return null;
    const say = (note: string) => {
      if (notes.get(row.id) === note) return;
      notes.set(row.id, note);
      phone.keepAwake(row.id, row.botId, note);
      for (const listener of listeners) listener();
    };
    say("Sending…");
    try {
      const copy = await phone.smallCopy(recording);
      const worthIt = () => phone.online() && waiting(row.id);
      const path = await keepTrying(
        () => phone.upload(row.botId, copy, (part) => say(sendingLine(part))),
        worthIt,
        phone.retryWaits,
      );
      say(sendingLine(1));
      const { words, ms } = await keepTrying(() => phone.hear(row.botId, path), worthIt, phone.retryWaits);
      if (!waiting(row.id)) return null;
      const { recording: _, ...rest } = row;
      const ready: Unanswered = {
        ...rest,
        text: words,
        paths: [path],
        voiceNote: { path, ms, wave: row.voiceNote?.wave ?? [], original: `files/${recording.name}` },
      };
      change(rows.map((r) => (r.id === row.id ? ready : r)));
      phone.sendOriginal(row.botId, recording);
      return ready;
    } catch {
      if (phone.online())
        change(
          rows.map((r) =>
            r.id === row.id ? { ...r, status: "rejected", error: "The recording didn't reach the Mac." } : r,
          ),
        );
      return null;
    } finally {
      notes.delete(row.id);
      phone.rest(row.id);
      for (const listener of listeners) listener();
    }
  }
  async function deliver(waitingRow: Unanswered) {
    const row = waitingRow.recording ? await hearRecording(waitingRow, waitingRow.recording) : waitingRow;
    if (!row) return;
    const receipt = await phone.send(row.id, command(row));
    if (!receipt || !waiting(row.id)) return;
    if (receipt.ok) remove(row.id);
    else change(rows.map((r) => (r.id === row.id ? { ...r, status: "rejected", error: receipt.error } : r)));
  }
  const fresh = ({ botId, text, paths, replyTo, part, voiceNote, recording }: Outgoing): Unanswered => ({
    id: phone.newId(),
    mac: phone.mac(),
    botId,
    text,
    paths,
    replyTo,
    ...(part ? { part } : {}),
    ...(voiceNote ? { voiceNote } : {}),
    ...(recording ? { recording } : {}),
    status: "sending",
  });
  return {
    rows: () => rows,
    note: (id: string) => notes.get(id) ?? null,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    send(message: Outgoing) {
      const row = fresh(message);
      change([...rows, row]);
      void deliver(row);
    },
    resend(id: string) {
      const refused = rows.find((row) => row.id === id);
      if (!refused) return;
      const row = fresh(refused);
      change([...rows.filter((r) => r !== refused), row]);
      void deliver(row);
    },
    remove,
    retry() {
      for (const row of rows) if (row.status === "sending" && row.mac === phone.mac()) void deliver(row);
    },
  };
}
