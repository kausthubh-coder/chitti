import { isTalk } from "@chitti/core/chat.logic";
import type { ChatHits, ChatItem, ChittiEvent, EventBody } from "@chitti/core/protocol";
import { namedChat, searchIndex } from "@chitti/core/search.logic";
import { filesIn, isSearchable, readText, SEARCHED_FILES } from "../bots/folders.ts";
import { chatHistory, HISTORY_EVENTS } from "../bots/history.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import { byChat, type Found, foundIn, foundInFile, MOST_FOUND } from "./chatSearch.logic.ts";

const READ_EVENTS = ["bot.created", "bot.deleted", ...HISTORY_EVENTS] as const satisfies EventBody["type"][];
const ITEMS_BEFORE = 40;
const ITEMS_AFTER = 40;

export type ChatSearch = ReturnType<typeof openChatSearch>;

export function openChatSearch(
  log: EventLog,
  folderOf: (botId: string) => string,
  bots: () => { id: string; name: string }[],
  report?: (line: string) => void,
) {
  const index = searchIndex<Found>();
  const chats = new Map<string, ReturnType<typeof chatHistory>>();
  const files = new Map<string, Map<string, string>>();
  const waiting = new Set<string>();
  let reading: Promise<void> = Promise.resolve();
  let closed = false;

  const itemKey = (botId: string, itemId: string) => `${botId} item ${itemId}`;
  const fileKey = (botId: string, path: string) => `${botId} file ${path}`;

  function forget(botId: string) {
    for (const id of chats.get(botId)?.byId.keys() ?? []) index.put(itemKey(botId, id), []);
    for (const path of files.get(botId)?.keys() ?? []) index.put(fileKey(botId, path), []);
    chats.delete(botId);
    files.delete(botId);
  }

  function read(event: ChittiEvent) {
    if (event.type === "bot.created" || event.type === "bot.deleted") {
      const botId = event.type === "bot.created" ? event.bot.id : event.botId;
      forget(botId);
      if (event.type === "bot.created") chats.set(botId, chatHistory(botId));
      return;
    }
    const botId = event.type === "item.added" ? event.item.botId : "botId" in event ? event.botId : null;
    const history = botId ? chats.get(botId) : undefined;
    if (!botId || !history) return;
    for (const id of history.add(event)) index.put(itemKey(botId, id), foundIn(history.byId.get(id)!));
  }

  async function readFiles(botId: string) {
    if (closed || !chats.has(botId)) return;
    const folder = folderOf(botId);
    const known = files.get(botId) ?? new Map<string, string>();
    files.set(botId, known);
    const listed = filesIn(folder);
    const texts = new Set(
      listed
        .filter(isSearchable)
        .slice(0, SEARCHED_FILES)
        .map(({ file }) => file),
    );
    const kept = listed
      .filter(({ file }) => texts.has(file))
      .concat(listed.filter((entry) => !isSearchable(entry)).slice(0, SEARCHED_FILES));
    const present = new Set(kept.map(({ file }) => file));
    for (const path of [...known.keys()].filter((path) => !present.has(path))) {
      index.put(fileKey(botId, path), []);
      known.delete(path);
    }
    for (const { file, at, size } of kept) {
      const version = `${at} ${size}`;
      if (known.get(file) === version) continue;
      const text = texts.has(file) ? await readText(folder, file) : "";
      if (closed || files.get(botId) !== known) return;
      index.put(fileKey(botId, file), foundInFile(botId, file, at, text));
      known.set(file, version);
      await new Promise(setImmediate);
    }
  }

  function filesChanged(botId: string) {
    if (waiting.has(botId)) return;
    waiting.add(botId);
    reading = reading
      .then(() => {
        waiting.delete(botId);
        return readFiles(botId);
      })
      .catch((error) => report?.(`Search couldn't read ${botId}'s files: ${error}`));
  }

  for (const event of log.eventsOfType(READ_EVENTS)) read(event);
  for (const botId of chats.keys()) filesChanged(botId);
  const unsubscribe = log.subscribe((event) => {
    read(event);
    if (event.type === "turn.ended" || event.type === "work.ended") filesChanged(event.botId);
    if (event.type === "item.added" && event.item.kind === "user" && event.item.attachments?.length)
      filesChanged(event.item.botId);
  });

  const findIn = (query: string, botId: string | null): ChatHits[] =>
    byChat(index.find(query, { limit: MOST_FOUND, ...(botId ? { only: (doc) => doc.botId === botId } : {}) }), query);

  const itemsOf = (botId: string): ChatItem[] | null => {
    const history = chats.get(botId);
    return history
      ? [...history.byId.values()]
          .map(({ item, answer }): ChatItem => (item.kind === "card" ? { ...item, answer } : item))
          .filter((item) => !isTalk(item) || !item.spoken)
      : null;
  };

  return {
    itemsOf,
    find(query: string, botId: string | null = null): ChatHits[] {
      const named = botId ? null : namedChat(query, bots());
      const inside = named ? findIn(named.query, named.botId) : [];
      return inside.length ? inside : findIn(query, botId);
    },
    around(botId: string, itemId: string): ChatItem[] | null {
      const items = itemsOf(botId) ?? [];
      const at = items.findIndex(({ id }) => id === itemId);
      return at < 0 ? null : items.slice(Math.max(0, at - ITEMS_BEFORE), at + ITEMS_AFTER + 1);
    },
    filesRead: () => reading,
    close() {
      closed = true;
      unsubscribe();
    },
  };
}
