import { botName } from "@chitti/core/bots.logic";
import { noticeFace } from "@chitti/core/notices.logic";
import type { Bot } from "@chitti/core/protocol";

export type Shared = {
  botId: string | null;
  title: string;
  text: string;
  files: { name: string; uri: string; image: boolean }[];
};

export function sharedText({ title, text }: Pick<Shared, "title" | "text">): string {
  const said = text.trim();
  const named = title.trim();
  return said && named && !said.includes(named) ? `${named}\n${said}` : said;
}

export function draftWith(draft: string, shared: Pick<Shared, "title" | "text">): string {
  return [draft.trimEnd(), sharedText(shared)].filter(Boolean).join("\n");
}

export function fileNames(files: Shared["files"]): string {
  const [first, ...rest] = files.map(({ name }) => name);
  if (!first) return "";
  return rest.length > 1 ? `${first} and ${rest.length} more` : [first, ...rest].join(" and ");
}

type Look = Pick<Bot, "id" | "name" | "color" | "blob" | "accessory">;
export const lookOf = ({ id, name, color, blob, accessory }: Look) => [id, name, color, blob, accessory].join();

export const shareTarget = (bot: Bot) => ({ botId: bot.id, name: botName(bot), face: noticeFace(bot, "resting") });
