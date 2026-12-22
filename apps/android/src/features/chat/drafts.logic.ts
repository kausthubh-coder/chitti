import type { Bot } from "@chitti/core/protocol";
import { z } from "zod";

const SAVE_AFTER_MS = 400;

const Draft = z.object({
  mac: z.string(),
  botId: z.string(),
  createdAt: z.number(),
  text: z.string(),
  paths: z.array(z.string()),
});
type Draft = z.infer<typeof Draft>;
type Written = Pick<Draft, "text" | "paths">;
export type DraftOwner = Pick<Bot, "id" | "createdAt">;

const NOTHING: Written = { text: "", paths: [] };

function restored(saved: string | null): Draft[] {
  if (!saved) return [];
  try {
    return z.array(Draft).parse(JSON.parse(saved));
  } catch {
    return [];
  }
}

export function createDrafts(phone: { saved: string | null; save: (rows: string) => void; mac: () => string }) {
  let rows: readonly Draft[] = restored(phone.saved);
  let saving: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const save = () => {
    if (!saving) return;
    clearTimeout(saving);
    saving = undefined;
    phone.save(JSON.stringify(rows));
  };
  const read = ({ id, createdAt }: DraftOwner): Written =>
    rows.find((row) => row.mac === phone.mac() && row.botId === id && row.createdAt === createdAt) ?? NOTHING;
  const write = (bot: DraftOwner, patch: Partial<Written>) => {
    const { text, paths } = { ...read(bot), ...patch };
    const mac = phone.mac();
    const others = rows.filter((row) => row.mac !== mac || row.botId !== bot.id);
    const draft = { mac, botId: bot.id, createdAt: bot.createdAt, text, paths };
    rows = text || paths.length ? [...others, draft] : others;
    for (const listener of listeners) listener();
    clearTimeout(saving);
    saving = setTimeout(save, SAVE_AFTER_MS);
  };
  return {
    read,
    write,
    save,
    clear(bot: DraftOwner) {
      write(bot, NOTHING);
      save();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
