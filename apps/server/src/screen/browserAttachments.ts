import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { join } from "node:path";
import { fileName, fileType } from "@chitti/core/files.logic";
import { z } from "zod";
import { botFolder } from "../bots/folders.ts";
import type { EventLog } from "../events/eventLog.ts";
import { ancestors, lockedUntil, pagePath } from "../pages/pages.logic.ts";
import { defineTool } from "../tools/gateway.ts";

const unavailable = "This chat attachment is missing, locked or changed. Ask him to attach the intended file again.";
export function browserAttachments(log: EventLog, home: string) {
  const eligible = (botId: string) =>
    log
      .uploads(botId)
      .filter(({ path, size }) => pagePath(path) === path && fileType(path) && size > 0 && size <= 128 * 1024 * 1024);
  return {
    list: defineTool({
      name: "browser_attachments",
      description:
        "List files he attached to this bot, by message and file ID. Match his message. Ask him if ambiguous. Use request_approval with screen_action.file before selection and for each following control.",
      input: z.object({}),
      async run(_, { botId }) {
        return JSON.stringify(
          eligible(botId).map(({ id, path, size, message, position }) => ({
            id,
            name: fileName(path),
            size,
            position,
            message: message.slice(0, 8),
          })),
        );
      },
    }),
    async read(botId: string, id: string) {
      try {
        const entry = eligible(botId).find((item) => item.id === id);
        if (!entry) throw new Error();
        const { path, digest, size, message, position } = entry;
        const root = await realpath(home);
        const folder = botFolder(root, botId);
        const source = join(folder, path);
        if ((await realpath(source)) !== source) throw new Error();
        for (const parent of ancestors(path)) {
          const opens = Bun.file(join(folder, parent, "OPENS"));
          if (
            (await opens.exists()) &&
            lockedUntil(path, [{ path: parent, from: (await opens.text()).trim() }], new Date())
          )
            throw new Error();
        }
        const handle = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
        try {
          const stat = await handle.stat();
          if (!stat.isFile() || stat.nlink !== 1 || stat.size !== size) throw new Error();
          const bytes = Buffer.alloc(size);
          let offset = 0;
          while (offset < size) {
            const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
            if (!bytesRead) throw new Error();
            offset += bytesRead;
          }
          if (createHash("sha256").update(bytes).digest("hex") !== digest || (await handle.stat()).size !== size)
            throw new Error();
          return {
            bytes,
            info: {
              id,
              digest,
              size,
              position,
              name: fileName(path),
              mime: fileType(path)!.mime.split(";")[0]!,
              message: message.slice(0, 8),
            },
          };
        } finally {
          await handle.close();
        }
      } catch {
        throw new Error(unavailable);
      }
    },
  };
}
export type BrowserAttachments = ReturnType<typeof browserAttachments>;
export type AttachmentInfo = Awaited<ReturnType<BrowserAttachments["read"]>>["info"];
