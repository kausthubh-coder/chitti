import { HeardVoice } from "@chitti/core/protocol";
import { useSyncExternalStore } from "react";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { fetchChitti } from "../../lib/store";
import { drafts } from "./drafts";
import { sendFile } from "./sendFile";
import { createUploads } from "./uploads.logic";

export const uploads = createUploads({
  send: sendFile,
  async hear(botId, path) {
    const heard = await fetchChitti(`/api/bots/${botId}/hear`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: JSON.stringify({ path }),
    });
    if (!heard.ok) throw new Error("The Mac couldn't hear the recording.");
    return HeardVoice.parse(await heard.json());
  },
  attached(bot, paths) {
    drafts.write(bot, { paths: [...drafts.read(bot).paths, ...paths] });
    drafts.save();
  },
  keepAwake: (botId, note) => ChittiNotifications?.showUpload(botId, note),
  rest: () => ChittiNotifications?.stopUpload(),
});

export const useUpload = (botId: string) => useSyncExternalStore(uploads.subscribe, () => uploads.read(botId));
