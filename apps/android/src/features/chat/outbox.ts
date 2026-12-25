import { randomUUID } from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { useEffect, useSyncExternalStore } from "react";
import { currentMac, getClient, useClient, useFromChitti } from "../../lib/store";
import { createOutbox, type Outgoing } from "./outbox.logic";

const KEY = "chitti-unsent";
const outbox = createOutbox({
  saved: SecureStore.getItem(KEY),
  save: (rows) => SecureStore.setItem(KEY, rows),
  newId: randomUUID,
  mac: currentMac,
  send: (id, command) => getClient().sendChatOnce(id, command),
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
  const online = useFromChitti(({ status }) => status === "online");
  useEffect(() => {
    if (client && online) outbox.retry();
  }, [client, online]);
}

export function useUnsent(botId: string) {
  const rows = useSyncExternalStore(outbox.subscribe, outbox.rows);
  return rows.filter((row) => row.botId === botId && row.mac === currentMac());
}
