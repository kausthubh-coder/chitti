import { File } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { currentMac } from "../../lib/store";
import { createOriginals } from "./originals.logic";
import { sendFile } from "./sendFile";
import { uploadService } from "./uploadService";

const KEY = "chitti-voice-originals";

export const originals = createOriginals({
  saved: SecureStore.getItem(KEY),
  save: (rows) => SecureStore.setItem(KEY, rows),
  mac: currentMac,
  exists: (uri) => new File(uri).exists,
  async upload({ botId, name, uri }) {
    uploadService.show(uri, botId, "Sending the full-quality recording…");
    try {
      await sendFile(botId, name, uri, () => {});
    } finally {
      uploadService.done(uri);
    }
  },
});
