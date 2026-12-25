import type { Unsent } from "@chitti/core/chat.logic";
import { type Command, PagePart, Quote, type Receipt, VoiceNote } from "@chitti/core/protocol";
import { z } from "zod";

const Unanswered = z.object({
  id: z.string(),
  mac: z.string(),
  botId: z.string(),
  text: z.string(),
  paths: z.array(z.string()),
  replyTo: Quote.nullable(),
  part: PagePart.optional(),
  voiceNote: VoiceNote.optional(),
  status: z.enum(["sending", "rejected"]),
  error: z.string().optional(),
}) satisfies z.ZodType<Unsent>;
export type Unanswered = z.infer<typeof Unanswered>;
export type Outgoing = Pick<Unanswered, "botId" | "text" | "paths" | "replyTo" | "part" | "voiceNote">;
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
}) {
  let rows: readonly Unanswered[] = restored(phone.saved);
  const listeners = new Set<() => void>();
  const change = (next: readonly Unanswered[]) => {
    rows = next;
    for (const listener of listeners) listener();
    phone.save(JSON.stringify(rows));
  };
  const remove = (id: string) => change(rows.filter((row) => row.id !== id));
  async function deliver(row: Unanswered) {
    const receipt = await phone.send(row.id, command(row));
    if (!receipt || !rows.some(({ id }) => id === row.id)) return;
    if (receipt.ok) remove(row.id);
    else change(rows.map((r) => (r.id === row.id ? { ...r, status: "rejected", error: receipt.error } : r)));
  }
  const fresh = ({ botId, text, paths, replyTo, part, voiceNote }: Outgoing): Unanswered => ({
    id: phone.newId(),
    mac: phone.mac(),
    botId,
    text,
    paths,
    replyTo,
    ...(part ? { part } : {}),
    ...(voiceNote ? { voiceNote } : {}),
    status: "sending",
  });
  return {
    rows: () => rows,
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
