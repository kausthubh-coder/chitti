import type { HeardVoice } from "@chitti/core/protocol";
import type { DraftOwner } from "./drafts.logic";

export type PickedFile = { name: string; uri: string };
export type Upload = { note: string | null; busy: boolean };

const IDLE: Upload = { note: null, busy: false };
const WRITING = "Writing out the words…";

export function createUploads(phone: {
  send: (botId: string, name: string, uri: string, onSent: (part: number) => void) => Promise<string>;
  hear: (botId: string, path: string) => Promise<HeardVoice>;
  attached: (bot: DraftOwner, paths: string[]) => void;
  keepAwake: (botId: string, note: string) => void;
  rest: () => void;
}) {
  const uploads = new Map<string, Upload>();
  const listeners = new Set<() => void>();
  const read = (botId: string) => uploads.get(botId) ?? IDLE;
  const set = (botId: string, upload: Upload) => {
    const before = read(botId);
    if (before.note === upload.note && before.busy === upload.busy) return;
    uploads.set(botId, upload);
    if (upload.busy && upload.note) phone.keepAwake(botId, upload.note);
    else if (![...uploads.values()].some(({ busy }) => busy)) phone.rest();
    for (const listener of listeners) listener();
  };
  return {
    read,
    async attach(bot: DraftOwner, files: PickedFile[]) {
      if (read(bot.id).busy) return;
      let failed: string | null = null;
      for (const { name, uri } of files) {
        set(bot.id, { note: `Attaching ${name}…`, busy: true });
        try {
          const path = await phone.send(bot.id, name, uri, (part) =>
            set(bot.id, {
              note: part < 1 ? `Attaching ${name}… ${Math.floor(part * 100)}%` : `Saving ${name} on the Mac…`,
              busy: true,
            }),
          );
          phone.attached(bot, [path]);
        } catch (error) {
          failed =
            error instanceof Error && error.message.startsWith("Couldn't attach")
              ? error.message
              : `Couldn't attach ${name}. Try again.`;
          break;
        }
      }
      set(bot.id, { note: failed, busy: false });
    },
    async voice(botId: string, { name, uri }: PickedFile): Promise<HeardVoice | null> {
      if (read(botId).busy) return null;
      set(botId, { note: "Sending…", busy: true });
      try {
        const path = await phone.send(botId, name, uri, (part) =>
          set(botId, { note: part < 1 ? `Sending… ${Math.floor(part * 100)}%` : WRITING, busy: true }),
        );
        set(botId, { note: WRITING, busy: true });
        const heard = await phone.hear(botId, path);
        set(botId, IDLE);
        return heard;
      } catch {
        set(botId, { note: "The voice message didn't send. Try again.", busy: false });
        return null;
      }
    },
    say(botId: string, note: string) {
      if (!read(botId).busy) set(botId, { note, busy: false });
    },
    forgetNote(botId: string) {
      if (!read(botId).busy) set(botId, IDLE);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
