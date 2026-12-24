import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { rename, rm, statfs, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";
import { formatBytes } from "@chitti/core/files.logic";
import type { FileInfo, UploadResult, UploadStarted } from "@chitti/core/protocol";
import { S3Client } from "bun";
import { uploadPath } from "./pages.logic.ts";

export type CloudAccess = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string };
type Stored = Pick<FileInfo, "path" | "size" | "modifiedAt">;
type Upload = Stored & { botId: string; copy?: Promise<UploadResult> | undefined };

const UPLOAD_LINK_S = 60 * 60;
const DOWNLOAD_LINK_S = 7 * 24 * 60 * 60;
const FORGET_UPLOAD_MS = 6 * 60 * 60_000;
const ANSWER_WITHIN_MS = 15_000;
const LARGEST_UPLOAD = 5_000_000_000;
const DISK_TO_KEEP_FREE = 1_500_000_000;

const reason = (error: unknown) => (error as { code?: string }).code ?? String(error);

export function cloudAccess(secret: string, bucket: string): CloudAccess | null {
  const found = /^([\da-f]{32})\/([\da-f]{32})\/([\da-f]{64})$/.exec(secret);
  return found
    ? {
        endpoint: `https://${found[1]}.r2.cloudflarestorage.com`,
        bucket,
        accessKeyId: found[2]!,
        secretAccessKey: found[3]!,
      }
    : null;
}

export function createCloudFiles(options: {
  access: CloudAccess;
  home: string;
  folderOf: (botId: string) => string | null;
  saved: (botId: string, path: string, digest: string, size: number) => void;
  report: (line: string) => void;
  freeBytes?: () => Promise<number>;
}) {
  const bucket = new S3Client({ ...options.access, region: "auto" });
  const uploads = new Map<string, Upload>();
  const copies = new Map<string, "copying" | "stored">();
  const incoming = join(options.home, "cache", "uploads");
  const freeBytes =
    options.freeBytes ??
    (async () => {
      const disk = await statfs(options.home);
      return disk.bavail * disk.bsize;
    });

  const keyOf = (botId: string, { path, size, modifiedAt }: Stored) =>
    `${botId}/${createHash("sha256")
      .update(`${path}\n${size}\n${Math.floor(modifiedAt)}`)
      .digest("hex")}`;

  const freePath = (botId: string, folder: string, name: string) =>
    uploadPath(
      name,
      (path) =>
        existsSync(join(folder, path)) || [...uploads.values()].some((u) => u.botId === botId && u.path === path),
    );

  async function copyToMac(id: string, upload: Upload): Promise<string> {
    const folder = options.folderOf(upload.botId);
    if (!folder) throw new Error("That bot is gone.");
    const key = keyOf(upload.botId, upload);
    const arriving = join(incoming, id);
    mkdirSync(incoming, { recursive: true });
    try {
      const digest = createHash("sha256");
      const file = Bun.file(arriving).writer();
      let size = 0;
      for await (const chunk of bucket.file(key).stream()) {
        digest.update(chunk);
        size += chunk.byteLength;
        file.write(chunk);
        await file.flush();
      }
      await file.end();
      if (size !== upload.size) throw new Error("The file didn't arrive whole.");
      await utimes(arriving, upload.modifiedAt / 1000, upload.modifiedAt / 1000);
      const path = existsSync(join(folder, upload.path))
        ? freePath(upload.botId, folder, upload.path.split("/").pop()!)
        : upload.path;
      const target = join(folder, path);
      mkdirSync(dirname(target), { recursive: true });
      await rename(arriving, target);
      options.saved(upload.botId, path, digest.digest("hex"), size);
      if (path === upload.path) copies.set(key, "stored");
      else await bucket.delete(key);
      return path;
    } finally {
      await rm(arriving, { force: true });
    }
  }

  async function keep(key: string, source: string) {
    if (copies.has(key)) return;
    copies.set(key, "copying");
    try {
      if (!(await bucket.exists(key))) await bucket.write(key, Bun.file(source));
      copies.set(key, "stored");
    } catch (error) {
      copies.delete(key);
      options.report(`couldn't copy a file to Cloudflare: ${reason(error)}`);
    }
  }

  return {
    async start(botId: string, name: string, size: number): Promise<UploadStarted | { error: string } | null> {
      const folder = options.folderOf(botId);
      if (!folder) return null;
      if (size > LARGEST_UPLOAD) return { error: `Files can be up to ${formatBytes(LARGEST_UPLOAD)}.` };
      const room = (await freeBytes()) - DISK_TO_KEEP_FREE;
      if (size > room) return { error: `The Mac only has room for ${formatBytes(Math.max(0, room))} more.` };
      const id = randomUUID();
      const upload: Upload = {
        botId,
        path: freePath(botId, folder, name),
        size,
        modifiedAt: Math.floor(Date.now() / 1000) * 1000,
      };
      uploads.set(id, upload);
      const key = keyOf(botId, upload);
      setTimeout(() => {
        uploads.delete(id);
        if (!upload.copy) void bucket.delete(key).catch(() => {});
      }, FORGET_UPLOAD_MS).unref();
      return { id, url: bucket.presign(key, { method: "PUT", expiresIn: UPLOAD_LINK_S }) };
    },
    async finish(botId: string, id: string): Promise<UploadResult | null> {
      const upload = uploads.get(id);
      if (!upload || upload.botId !== botId) return null;
      upload.copy ??= copyToMac(id, upload).then(
        (path) => ({ path }),
        (error) => {
          upload.copy = undefined;
          options.report(`couldn't bring an upload to the Mac: ${reason(error)}`);
          return { error: "The Mac couldn't save it." };
        },
      );
      return Promise.race([upload.copy, Bun.sleep(ANSWER_WITHIN_MS).then(() => ({ waiting: true as const }))]);
    },
    stored: (botId: string, info: Stored) => copies.get(keyOf(botId, info)) === "stored",
    link(botId: string, source: string, info: Stored, disposition: string): string {
      const key = keyOf(botId, info);
      void keep(key, source);
      return bucket.presign(key, {
        method: "GET",
        expiresIn: DOWNLOAD_LINK_S,
        contentDisposition: disposition,
      });
    },
    async forget(botId: string) {
      for (;;) {
        const { contents = [], isTruncated } = await bucket.list({ prefix: `${botId}/` });
        await Promise.all(contents.map(({ key }) => bucket.delete(key)));
        if (!isTruncated || !contents.length) return;
      }
    },
  };
}

export type CloudFiles = ReturnType<typeof createCloudFiles>;
