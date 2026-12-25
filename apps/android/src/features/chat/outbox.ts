import { HeardVoice } from "@chitti/core/protocol";
import { randomUUID } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { useEffect, useSyncExternalStore } from "react";
import { ChittiNotifications } from "../../../modules/chitti-notifications";
import { currentMac, fetchChitti, getClient, useChitti, useClient } from "../../lib/store";
import { originals } from "./originals";
import { createOutbox, type Outgoing } from "./outbox.logic";
import { sendFile } from "./sendFile";
import { uploadService } from "./uploadService";

const KEY = "chitti-unsent";
const outbox = createOutbox({
  saved: SecureStore.getItem(KEY),
  save: (rows) => SecureStore.setItem(KEY, rows),
  newId: randomUUID,
  mac: currentMac,
  send: (id, command) => getClient().sendChatOnce(id, command),
  online: () => getClient().getSnapshot().status === "online",
  smallCopy: async ({ name, uri }) => ({
    name: name.replace(/\.wav$/, ".m4a"),
    uri: await ChittiNotifications!.voiceCopy(uri),
  }),
  upload: (botId, { name, uri }, onSent) => sendFile(botId, name, uri, onSent),
  async hear(botId, path) {
    const heard = await fetchChitti(`/api/bots/${botId}/hear`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-chitti": "1" },
      body: JSON.stringify({ path }),
    });
    if (!heard.ok) throw new Error("The Mac couldn't hear the recording.");
    return HeardVoice.parse(await heard.json());
  },
  sendOriginal: originals.add,
  keepAwake: uploadService.show,
  rest: uploadService.done,
});

export const sendMessage = ({
  paths = [],
  replyTo = null,
  ...message
}: Partial<Outgoing> & Pick<Outgoing, "botId" | "text">) => outbox.send({ ...message, paths, replyTo });
export const deleteUnsent = outbox.remove;
export const resend = outbox.resend;

export function useOutbox() {
  const client = useClient();
  const { status } = useChitti();
  useEffect(() => {
    if (!client || status !== "online") return;
    outbox.retry();
    void originals.run();
  }, [client, status]);
}

export const useSendingNote = (id: string) => useSyncExternalStore(outbox.subscribe, () => outbox.note(id));

export function useUnsent(botId: string) {
  const rows = useSyncExternalStore(outbox.subscribe, outbox.rows);
  return rows.filter((row) => row.botId === botId && row.mac === currentMac());
}
