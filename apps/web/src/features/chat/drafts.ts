import type { Attachment, Bot, Quote, Receipt } from "@chitti/core/protocol";

export const pendingChatKey = "chitti.pending-chat.v1";
export function forgetChatRecovery() {
  try {
    sessionStorage.removeItem(pendingChatKey);
  } catch {}
}

export type Pending = Attachment & { name: string; preview: string | null; source?: string };
export type Reply = { quote: Quote; selection?: boolean };
export type Draft = { text: string; files: Pending[]; reply: Reply | null };
type State = { current: Draft; saved: Draft[]; notice: string; uploading: boolean; sending: number; waiting: number };

const empty = (): Draft => ({ text: "", files: [], reply: null });
const occupied = (d: Draft) => Boolean(d.text || d.reply || d.files.length);
export function releaseFiles(files: Pending[]) {
  for (const file of files) if (file.preview) URL.revokeObjectURL(file.preview);
}

function createDraft() {
  let state: State = { current: empty(), saved: [], notice: "", uploading: false, sending: 0, waiting: 0 };
  const listeners = new Set<() => void>();
  const update = (patch: Partial<State>) => {
    state = { ...state, ...patch };
    for (const notify of listeners) notify();
  };
  const edit = (patch: Partial<Draft>) => update({ current: { ...state.current, ...patch } });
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
    async upload(message: string, receive: () => Promise<Pending[]>) {
      if (state.uploading) return;
      update({ uploading: true, notice: message });
      try {
        const files = await receive();
        update({ current: { ...state.current, files: [...state.current.files, ...files] }, notice: "" });
      } catch (error) {
        update({ notice: error instanceof Error ? error.message : "Couldn’t attach that file. Try again." });
      } finally {
        update({ uploading: false });
      }
    },
    remove(file: Pending) {
      releaseFiles([file]);
      edit({ files: state.current.files.filter((v) => v !== file) });
    },
    async send(dispatch: (draft: Draft) => Promise<Receipt | null>) {
      const sent = state.current;
      if (state.uploading || (!sent.text.trim() && !sent.files.length)) return;
      const cleared = empty();
      update({ current: cleared, notice: "", sending: state.sending + 1 });
      let delayed = false;
      const timer = setTimeout(() => {
        delayed = true;
        update({ waiting: state.waiting + 1 });
      }, 1800);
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
      } finally {
        clearTimeout(timer);
        update({ sending: state.sending - 1, waiting: state.waiting - (delayed ? 1 : 0) });
      }
      if (state.current === cleared && !state.uploading) update({ current: sent, notice: error });
      else update({ saved: [...state.saved, sent], notice: state.notice || error });
    },
    review(recovered?: Draft) {
      const [draft, ...saved] = recovered ? [recovered, ...state.saved] : state.saved;
      if (!draft || state.uploading) return;
      if (occupied(state.current)) saved.push(state.current);
      update({ current: draft, saved, notice: "" });
    },
    clear() {
      for (const draft of [state.current, ...state.saved]) releaseFiles(draft.files);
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
    const { current, saved } = previous.draft.read();
    for (const draft of [current, ...saved]) releaseFiles(draft.files);
  }
  const draft = createDraft();
  sessions.set(bot.id, { createdAt: bot.createdAt, draft });
  return draft;
}
