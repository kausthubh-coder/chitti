import { useSyncExternalStore } from "react";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { drafts } from "./drafts";
import { sendFile } from "./sendFile";
import { createUploads } from "./uploads.logic";

export const uploads = createUploads({
  send: sendFile,
  attached(bot, paths) {
    drafts.write(bot, { paths: [...drafts.read(bot).paths, ...paths] });
    drafts.save();
  },
  keepAwake: (botId, note) => ChittiNotifications?.showUpload(botId, note),
  rest: () => ChittiNotifications?.stopUpload(),
});

export const useUpload = (botId: string) => useSyncExternalStore(uploads.subscribe, () => uploads.read(botId));
