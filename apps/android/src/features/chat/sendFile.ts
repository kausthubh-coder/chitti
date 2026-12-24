import { uploadFile } from "@chitti/core/upload.logic";
import { File } from "expo-file-system";
import { fetchChitti } from "../../lib/store";
import { attachmentUpload } from "./upload.logic";

export function sendFile(botId: string, name: string, uri: string, onSent: (part: number) => void) {
  const file = new File(uri);
  return uploadFile(
    botId,
    { name, size: file.size ?? 0 },
    {
      ask: (path, body) =>
        fetchChitti(path, {
          method: "POST",
          headers: { "content-type": "application/json", "x-chitti": "1" },
          body: JSON.stringify(body),
        }),
      async toCloud(url) {
        const sent = await file.upload(url, {
          httpMethod: "PUT",
          onProgress: ({ bytesSent, totalBytes }) => onSent(bytesSent / totalBytes),
        });
        return sent.status === 200;
      },
      async toMac() {
        const body = await fetch(uri).then((r) => r.blob());
        const upload = attachmentUpload(botId, name, body);
        return fetchChitti(upload.path, upload.init);
      },
    },
  );
}
