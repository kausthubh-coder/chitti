import { Attachment, BotId, PagePart, Quote, VoiceNote } from "@chitti/core/protocol";
import { z } from "zod";
import { forgetChatRecovery, pendingChatKey as key } from "./drafts";

const message = z.object({
  id: z.uuid(),
  botId: BotId,
  createdAt: z.number(),
  createdSeq: z.number().optional(),
  draft: z.object({
    text: z.string(),
    files: z.array(Attachment.extend({ name: z.string(), preview: z.null(), source: z.string().optional() })).max(10),
    reply: z.object({ quote: Quote, selection: z.boolean().optional() }).nullable(),
    part: PagePart.optional(),
    voiceNote: VoiceNote.optional(),
  }),
});
const journal = z.object({ scope: z.string(), messages: z.array(message) });
export type Message = z.infer<typeof message>;

export function loadPending(scope: string): Message[] {
  const saved = sessionStorage.getItem(key);
  if (!saved) return [];
  try {
    const data = journal.parse(JSON.parse(saved));
    if (data.scope === scope) return data.messages;
  } catch {}
  forgetChatRecovery();
  return [];
}

export function savePending(scope: string, messages: Message[]): boolean {
  try {
    if (!messages.length) {
      sessionStorage.removeItem(key);
      return true;
    }
    const data = JSON.stringify(journal.parse({ scope, messages }));
    sessionStorage.setItem(key, data);
    return sessionStorage.getItem(key) === data;
  } catch {
    return false;
  }
}
