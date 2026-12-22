import type { Unsent } from "@chitti/core/chat.logic";
import type { Command, Quote } from "@chitti/core/protocol";
import { randomUUID } from "expo-crypto";
import { useEffect, useSyncExternalStore } from "react";
import { getClient, useChitti, useClient } from "../../lib/store";

type Outgoing = { botId: string; text: string; paths: string[]; replyTo: Quote | null };
export type Unanswered = Unsent & Outgoing & { client: ReturnType<typeof getClient> };

let rows: readonly Unanswered[] = [];
const listeners = new Set<() => void>();
const publish = (next: readonly Unanswered[]) => {
  rows = next;
  for (const listener of listeners) listener();
};

function command({ botId, text, paths, replyTo }: Outgoing): Extract<Command, { type: "chat.send" }> {
  return {
    type: "chat.send",
    botId,
    text,
    ...(paths.length ? { attachments: paths.map((path) => ({ path })) } : {}),
    ...(replyTo ? { replyTo: replyTo.id } : {}),
  };
}

async function deliver(row: Unanswered) {
  const receipt = await row.client.sendChatOnce(row.id, command(row));
  if (!receipt) return;
  if (receipt.ok) deleteUnsent(row.id);
  else publish(rows.map((r) => (r.id === row.id ? { ...r, status: "rejected", error: receipt.error } : r)));
}

export function sendMessage({
  botId,
  text,
  paths = [],
  replyTo = null,
}: Partial<Outgoing> & Pick<Outgoing, "botId" | "text">) {
  const row: Unanswered = {
    id: randomUUID(),
    botId,
    text,
    paths,
    replyTo,
    status: "sending",
    client: getClient(),
  };
  publish([...rows, row]);
  void deliver(row);
}

export function deleteUnsent(id: string) {
  publish(rows.filter((row) => row.id !== id));
}

export function resend(row: Unanswered) {
  deleteUnsent(row.id);
  sendMessage(row);
}

export function useOutbox() {
  const client = useClient();
  const { status } = useChitti();
  useEffect(() => {
    if (rows.some((row) => row.client !== client)) publish(rows.filter((row) => row.client === client));
    if (status === "online") for (const row of rows) if (row.status === "sending") void deliver(row);
  }, [client, status]);
}

export function useUnsent(botId: string) {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => rows,
  ).filter((row) => row.botId === botId);
}
