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

const maxSize = 128 * 1024 * 1024;
const unavailable =
  "This attachment is missing, locked or changed. Check browser_attachments and the original file again.";

async function readFileForUpload(
  home: string,
  botId: string,
  path: string,
  expected?: { size: number; digest: string },
) {
  if (pagePath(path) !== path || !fileType(path) || /[\\\p{Cc}\p{Bidi_Control}]/u.test(path)) throw new Error();
  const folder = botFolder(await realpath(home), botId);
  const source = join(folder, path);
  if ((await realpath(source)) !== source) throw new Error();
  for (const parent of ancestors(path)) {
    const opens = Bun.file(join(folder, parent, "OPENS"));
    if ((await opens.exists()) && lockedUntil(path, [{ path: parent, from: (await opens.text()).trim() }], new Date()))
      throw new Error();
  }
  const handle = await open(source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    const size = stat.size;
    if (!stat.isFile() || stat.nlink !== 1 || size <= 0 || size > maxSize || (expected && size !== expected.size))
      throw new Error();
    if ((await realpath(source)) !== source) throw new Error();
    const bytes = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await handle.read(bytes, offset, size - offset, offset);
      if (!bytesRead) throw new Error();
      offset += bytesRead;
    }
    const digest = createHash("sha256").update(bytes).digest("hex");
    const after = await handle.stat();
    if (
      (expected && digest !== expected.digest) ||
      after.size !== size ||
      after.nlink !== 1 ||
      after.ctimeMs !== stat.ctimeMs
    )
      throw new Error();
    return { bytes, digest, size };
  } finally {
    await handle.close();
  }
}

export function browserAttachments(log: EventLog, home: string) {
  const eligible = (botId: string) =>
    log
      .uploads(botId)
      .filter(({ path, size }) => pagePath(path) === path && fileType(path) && size > 0 && size <= maxSize);
  return {
    list: defineTool({
      name: "browser_attachments",
      description:
        "With no arguments list his sent chat attachments. For your own outputs pass paths under files/ relative to this bot folder. Returns IDs in order, without uploading. Use each ID in screen_action.file for selection and subsequent approvals. Do not ask him to download and reattach your files.",
      input: z.object({
        paths: z
          .array(z.string().min(1).max(1024))
          .min(1)
          .max(16)
          .optional()
          .describe("Exact relative paths of finished bot files, e.g. files/covers/banner.png"),
      }),
      async run({ paths }, { botId, signal }) {
        if (paths) {
          const entries = [];
          for (const [index, path] of paths.entries()) {
            signal.throwIfAborted();
            if (!path.startsWith("files/"))
              throw new Error("Save the finished output under files/ in your own folder and use its relative path.");
            const { digest, size } = await readFileForUpload(home, botId, path).catch(() => {
              throw new Error(
                `Cannot prepare workspace file ${index + 1}. Check the exact path under files/, supported type, size (1 byte to 128 MiB), and that it is a regular unlocked file without links.`,
              );
            });
            const id = log.registerWorkspaceUpload(botId, path, digest, size);
            if (!id)
              throw new Error(
                `File ${index + 1} is a chat upload. Use browser_attachments without paths to match the sent message.`,
              );
            entries.push({ id, name: fileName(path), size, source: "workspace", position: index + 1 });
          }
          return JSON.stringify(entries);
        }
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
        const workspace = log.workspaceUpload(botId, id);
        const chat = workspace ? undefined : eligible(botId).find((item) => item.id === id);
        const entry = workspace ?? chat;
        if (!entry) throw new Error();
        const { path, digest, size } = entry;
        const { bytes } = await readFileForUpload(home, botId, path, entry);
        const source = chat ? `File ${chat.position} in message ${chat.message.slice(0, 8)}` : `${botId} workspace`;
        return {
          bytes,
          info: { id, digest, size, source, name: fileName(path), mime: fileType(path)!.mime.split(";")[0]! },
        };
      } catch {
        throw new Error(unavailable);
      }
    },
  };
}
export type BrowserAttachments = ReturnType<typeof browserAttachments>;
export type AttachmentInfo = Awaited<ReturnType<BrowserAttachments["read"]>>["info"];
