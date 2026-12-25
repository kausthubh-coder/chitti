import { useSyncExternalStore } from "react";
import { drafts } from "./drafts";
import { sendFile } from "./sendFile";
import { uploadService } from "./uploadService";
import { createUploads } from "./uploads.logic";

const JOB = "attachments";

export const uploads = createUploads({
  send: sendFile,
  attached(bot, paths) {
    drafts.write(bot, { paths: [...drafts.read(bot).paths, ...paths] });
    drafts.save();
  },
  keepAwake: (botId, note) => uploadService.show(JOB, botId, note),
  rest: () => uploadService.done(JOB),
});

export const useUpload = (botId: string) => useSyncExternalStore(uploads.subscribe, () => uploads.read(botId));
