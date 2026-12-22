import { CardDate } from "@chitti/core/protocol";
import { z } from "zod";
import { textFiles } from "../bots/folders.ts";
import { HISTORY_EVENTS, historyEntries } from "../bots/history.logic.ts";
import type { EventLog } from "../events/eventLog.ts";
import { defineTool } from "../tools/gateway.ts";
import { chatPassage, FACT_EVENTS, factPassages, opened, type Passage, rank, results } from "./search.logic.ts";

const CHUNK_CHARS = 800;
const NEWEST = 12;

function chunks(text: string): string[] {
  const parts: string[] = [];
  let part = "";
  for (const paragraph of text.split(/\n\s*\n/)) {
    if (part && part.length + paragraph.length > CHUNK_CHARS) {
      parts.push(part);
      part = "";
    }
    part += `${paragraph}\n\n`;
  }
  return part.trim() ? [...parts, part] : parts;
}

export function searchTool(log: EventLog, folderOf: (botId: string) => string) {
  return defineTool({
    name: "search",
    loaded: true,
    description:
      "Find anything said, decided or made before: every past message in this chat, your files, and old notes. Leave out query to list the newest messages, or the ones between two dates. Pass a result's id to read it in full.",
    input: z.object({
      query: z.string().max(300).optional(),
      after: CardDate.optional().describe("First day, YYYY-MM-DD"),
      before: CardDate.optional().describe("Last day, YYYY-MM-DD"),
      id: z.string().min(4).max(128).optional(),
    }),
    async run({ query, after, before, id }, { botId }) {
      const now = Date.now();
      const chat = historyEntries(log.botEvents(botId, HISTORY_EVENTS), botId)
        .map(chatPassage)
        .filter((passage) => passage !== null);
      if (id) return opened(chat, id, now);
      const from = after ? new Date(`${after}T00:00:00`).getTime() : 0;
      const to = before ? new Date(`${before}T23:59:59.999`).getTime() : now;
      const inRange = (passage: Passage) => passage.at >= from && passage.at <= to;
      if (!query?.trim()) return results(chat.filter(inRange).slice(-NEWEST), "", now);
      const files = (await textFiles(folderOf(botId))).flatMap(({ file, at, text }) =>
        chunks(text).map((part): Passage => ({ at, from: `your file ${file}`, text: part })),
      );
      const notes = factPassages(log.eventsOfType(FACT_EVENTS), botId);
      return results(rank([...chat, ...notes, ...files].filter(inRange), query), query, now);
    },
  });
}
