import type { NamedFile } from "./attach.logic";
import type { DraftStore } from "./drafts";
import { sendFile } from "./sendFile";

export function attach(botId: string, draft: DraftStore, files: NamedFile[]) {
  if (!files.length) return;
  draft.attach(
    files.map(({ file, name, source }) => ({
      name,
      source,
      size: file.size,
      preview: /^(image|video)\//.test(file.type) ? URL.createObjectURL(file) : null,
      send: (onSent, signal) => sendFile(botId, name, file, onSent, signal),
    })),
  );
}
