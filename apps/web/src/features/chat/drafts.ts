import { randomId } from "@chitti/core/client";
import type { Attachment, Bot, PagePart, Quote, Receipt, VoiceNote } from "@chitti/core/protocol";
import { UploadFailed } from "@chitti/core/upload.logic";

export const pendingChatKey = "chitti.pending-chat.v1";
export function forgetChatRecovery() {
  try {
    sessionStorage.removeItem(pendingChatKey);
  } catch {}
}

export const MOST_FILES = 10;

type Shown = { id?: string; name: string; preview: string | null; size?: number; source?: string | undefined };
export type Pending = Attachment & Shown;
export type Attaching = Shown & {
  send: (onSent: (part: number) => void, signal: AbortSignal) => Promise<string>;
};
export type Upload = Attaching & { id: string; part: number; failed: string | null };
export type Reply = { quote: Quote; selection?: boolean };
export type Draft = {
  text: string;
  files: Pending[];
  reply: Reply | null;
  part?: PagePart | undefined;
  voiceNote?: VoiceNote | undefined;
};
type State = { current: Draft; saved: Draft[]; notice: string; uploads: Upload[]; queued: (() => void) | null };

const empty = (): Draft => ({ text: "", files: [], reply: null });
const fixFirst = (name: string) => `Try ${name} again or remove it, then send.`;
const occupied = (d: Draft) => Boolean(d.text || d.reply || d.part || d.files.length);
export function releaseFiles(files: Shown[]) {
  for (const file of files) if (file.preview) URL.revokeObjectURL(file.preview);
}

function createDraft() {
  let state: State = { current: empty(), saved: [], notice: "", uploads: [], queued: null };
  let sending: { id: string; stop: AbortController } | null = null;
  const listeners = new Set<() => void>();
  const update = (patch: Partial<State>) => {
    state = { ...state, ...patch };
    for (const notify of listeners) notify();
  };
  const edit = (patch: Partial<Draft>) => update({ current: { ...state.current, ...patch }, queued: null });
  const patchUpload = (id: string, patch: Partial<Upload>) =>
    update({ uploads: state.uploads.map((upload) => (upload.id === id ? { ...upload, ...patch } : upload)) });
  const waiting = () => state.uploads.find(({ failed }) => !failed);
  async function sendWaiting() {
    if (sending) return;
    for (let next = waiting(); next; next = waiting()) {
      const { id, name, preview, size, source, send } = next;
      const stop = new AbortController();
      sending = { id, stop };
      let percent = 0;
      try {
        const path = await send((part) => {
          const now = Math.floor(part * 100);
          if (now === percent || stop.signal.aborted) return;
          percent = now;
          patchUpload(id, { part });
        }, stop.signal);
        if (stop.signal.aborted) continue;
        update({
          uploads: state.uploads.filter((upload) => upload.id !== id),
          current: { ...state.current, files: [...state.current.files, { id, path, name, preview, size, source }] },
        });
      } catch (error) {
        if (stop.signal.aborted) continue;
        patchUpload(id, { failed: (error instanceof UploadFailed && error.reason) || "Didn't attach" });
        if (state.queued) update({ queued: null, notice: fixFirst(name) });
      }
    }
    sending = null;
    const { queued } = state;
    if (!queued) return;
    update({ queued: null });
    queued();
  }
  const dropUploads = (gone: Upload[]) => {
    releaseFiles(gone);
    update({ uploads: state.uploads.filter((upload) => !gone.includes(upload)), queued: null, notice: "" });
    if (gone.some(({ id }) => id === sending?.id)) sending?.stop.abort();
  };
  return {
    read: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    edit,
    notice(message: string) {
      update({ notice: message });
    },
    attach(files: Attaching[]) {
      const room = Math.max(0, MOST_FILES - state.current.files.length - state.uploads.length);
      const left = files.slice(room);
      releaseFiles(left);
      update({
        uploads: [
          ...state.uploads,
          ...files.slice(0, room).map((file) => ({ ...file, id: randomId(), part: 0, failed: null })),
        ],
        queued: null,
        notice: left.length
          ? `A message can have up to ${MOST_FILES} files. ${left.length === 1 ? `${left[0]!.name} was` : `${left.length} were`} left out.`
          : "",
      });
      void sendWaiting();
    },
    retry(upload: Upload) {
      patchUpload(upload.id, { failed: null, part: 0 });
      update({ notice: "" });
      void sendWaiting();
    },
    cancel(upload: Upload) {
      dropUploads(state.uploads.filter(({ id }) => id === upload.id));
    },
    sendWhenAttached(send: () => void) {
      const failed = state.uploads.find((upload) => upload.failed);
      if (failed) update({ notice: fixFirst(failed.name) });
      else update({ queued: send });
    },
    dontSendYet() {
      update({ queued: null });
    },
    remove(file: Pending) {
      releaseFiles([file]);
      const { voiceNote } = state.current;
      edit({
        files: state.current.files.filter((v) => v !== file),
        voiceNote: voiceNote?.path === file.path ? undefined : voiceNote,
      });
    },
    async send(dispatch: (draft: Draft) => Promise<Receipt | null>) {
      const sent = state.current;
      if (state.uploads.length || (!sent.text.trim() && !sent.files.length)) return;
      const cleared = empty();
      update({ current: cleared, notice: "" });
      let error: string;
      try {
        const receipt = await dispatch(sent);
        if (receipt === null || receipt.ok) {
          releaseFiles(sent.files);
          return;
        }
        error = receipt.error;
      } catch {
        error = "Delivery is uncertain. Check the chat before trying again.";
      }
      if (state.current === cleared && !state.uploads.length) update({ current: sent, notice: error });
      else update({ saved: [...state.saved, sent], notice: state.notice || error });
    },
    review(recovered?: Draft) {
      const [draft, ...saved] = recovered ? [recovered, ...state.saved] : state.saved;
      if (!draft || state.uploads.length) return;
      if (occupied(state.current)) saved.push(state.current);
      update({ current: draft, saved, notice: "" });
    },
    clear() {
      for (const draft of [state.current, ...state.saved]) releaseFiles(draft.files);
      dropUploads(state.uploads);
      update({ current: empty(), saved: [], notice: "" });
    },
    discard() {
      const [draft, ...saved] = state.saved;
      if (!draft) return;
      releaseFiles(draft.files);
      update({ saved, notice: "" });
    },
  };
}

export type DraftStore = ReturnType<typeof createDraft>;
const sessions = new Map<string, { createdAt: number; draft: DraftStore }>();

export function clearDrafts() {
  for (const { draft } of sessions.values()) draft.clear();
  sessions.clear();
}

export function draftFor(bot: Pick<Bot, "id" | "createdAt">): DraftStore {
  const previous = sessions.get(bot.id);
  if (previous?.createdAt === bot.createdAt) return previous.draft;
  if (previous) {
    const { current, saved, uploads } = previous.draft.read();
    for (const { files } of [current, ...saved]) releaseFiles(files);
    releaseFiles(uploads);
  }
  const draft = createDraft();
  sessions.set(bot.id, { createdAt: bot.createdAt, draft });
  return draft;
}
