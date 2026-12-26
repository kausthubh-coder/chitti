import { randomBytes } from "node:crypto";
import { realpath, stat } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileGroup, fileName, filesShown, fileType, previewable, thumbnailed } from "@chitti/core/files.logic";
import type { ChatItem, FileGroup, FileInfo, FileLink, ShownFiles } from "@chitti/core/protocol";
import { z } from "zod";
import { botFolder } from "../bots/folders.ts";
import type { CloudFiles } from "./cloudFiles.ts";
import { ancestors, botFilePath, lockedUntil, PAGE_POLICY, pagePath, type Reserved } from "./pages.logic.ts";
import { filePreview, previewFormat } from "./previews.ts";

export const FileLinkRequest = z.object({
  path: z.string().refine((path) => !/\p{Surrogate}/u.test(path)),
  view: z.enum(["file", "preview"]),
});
export const THUMB_CACHE = "private, max-age=300";
const SHOWN_AT_ONCE = 50;
const LINK_LIFETIME_MS = 15 * 60_000;
const FILE_HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

export type FileView = "page" | "file-info" | "preview" | "thumb";
type OpenFile = {
  source: string;
  type: NonNullable<ReturnType<typeof fileType>>;
  info: FileInfo;
};
type Grant = { botId: string; path: string; view: "file" | "preview"; expiresAt: number };

const notFound = () => new Response("not found", { status: 404, headers: FILE_HEADERS });

function disposition(name: string) {
  const ascii = name.replace(/[^A-Za-z0-9 ._-]/g, "_");
  const utf8 = encodeURIComponent(name).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

function fileResponse(req: Request, file: Bun.BunFile, size: number, headers: Headers) {
  headers.set("accept-ranges", "bytes");
  const range = req.headers.get("range");
  const bytes = !req.headers.has("if-range") && range ? /^bytes=(\d*)-(\d*)$/i.exec(range) : null;
  if (bytes && (bytes[1] || bytes[2])) {
    const start = bytes[1] ? Number(bytes[1]) : Math.max(0, size - Number(bytes[2]));
    const end = bytes[1] && bytes[2] ? Math.min(size - 1, Number(bytes[2])) : size - 1;
    if (start > end) {
      headers.set("content-range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set("content-range", `bytes ${start}-${end}/${size}`);
    headers.set("content-length", String(end - start + 1));
    return new Response(req.method === "HEAD" ? null : file.slice(start, end + 1), { status: 206, headers });
  }
  headers.set("content-length", String(size));
  return new Response(req.method === "HEAD" ? null : range ? file.stream() : file, { headers });
}

export function createFiles(home: string, hasBot: (botId: string) => boolean, cloud: CloudFiles | null = null) {
  const links = new Map<string, Grant>();

  async function open(botId: string, path: string | null, scope?: string): Promise<OpenFile | Response> {
    const type = path ? fileType(path) : null;
    if (!path || !type?.mime || !hasBot(botId)) return notFound();
    try {
      const dir = await realpath(botFolder(home, botId));
      const source = await realpath(join(dir, path)).catch(() => null);
      const canonical = source ? relative(dir, source) : path;
      if (!botFilePath(canonical)) return notFound();
      if (scope && source) {
        const scopedDir = await realpath(join(dir, scope));
        if (!botFilePath(relative(scopedDir, source))) return notFound();
      }
      const reserved: Reserved[] = [];
      for (const folder of new Set([...ancestors(path), ...ancestors(canonical)])) {
        const opens = Bun.file(join(dir, folder, "OPENS"));
        if (await opens.exists()) reserved.push({ path: `${folder}/`, from: (await opens.text()).trim() });
      }
      const now = new Date();
      const until = lockedUntil(path, reserved, now) ?? lockedUntil(canonical, reserved, now);
      if (until)
        return new Response(`This is a reserved practice form. It opens on ${until}.`, {
          status: 403,
          headers: { ...FILE_HEADERS, "content-type": "text/plain; charset=utf-8" },
        });
      if (!source) return notFound();
      const file = await stat(source);
      if (!file.isFile()) return notFound();
      return {
        source,
        type,
        info: {
          path,
          size: file.size,
          modifiedAt: file.mtimeMs,
          preview: previewable(type),
          thumb: thumbnailed(type),
        },
      };
    } catch {
      return notFound();
    }
  }

  async function serve(
    req: Request,
    botId: string,
    path: string | null,
    view: FileView,
    download: boolean,
    scope?: string,
  ) {
    const file = await open(botId, path, scope);
    if (file instanceof Response) return file;
    const { source, type, info } = file;
    const attachment = disposition(fileName(info.path));
    if (view === "file-info")
      return Response.json(cloud ? { ...info, cloudUrl: cloud.link(botId, source, info, attachment) } : info, {
        headers: FILE_HEADERS,
      });
    if (view === "preview" || view === "thumb") {
      if (!info[view]) return notFound();
      const generated = await filePreview(home, botId, source, info, type, view);
      if (!generated)
        return new Response(
          `Quick Look couldn't make a ${view === "preview" ? "preview" : "thumbnail"} for this file.`,
          {
            status: 422,
            headers: { ...FILE_HEADERS, "content-type": "text/plain; charset=utf-8" },
          },
        );
      const headers = new Headers(FILE_HEADERS);
      const format = previewFormat(type, view);
      if (view === "thumb") {
        headers.set("content-type", "image/png");
        headers.set("cache-control", THUMB_CACHE);
      } else if (format === "html") {
        headers.set("content-type", "text/html; charset=utf-8");
        headers.set("content-security-policy", PAGE_POLICY);
      } else headers.set("content-type", format === "jpg" ? "image/jpeg" : "image/png");
      if (view === "preview" && download)
        headers.set("content-disposition", disposition(`${fileName(info.path)}.${format}`));
      const body = Bun.file(generated);
      return fileResponse(req, body, body.size, headers);
    }
    if (download && cloud?.stored(botId, info))
      return new Response(null, {
        status: 302,
        headers: { ...FILE_HEADERS, location: cloud.link(botId, source, info, attachment) },
      });
    const headers = new Headers({ ...FILE_HEADERS, "content-type": type.mime });
    if (type.kind === "page" || type.kind === "text" || type.mime === "image/svg+xml")
      headers.set("content-security-policy", PAGE_POLICY);
    headers.set("content-disposition", download || info.preview || type.kind === "archive" ? attachment : "inline");
    return fileResponse(req, Bun.file(source), info.size, headers);
  }

  return {
    read(req: Request, botId: string, raw: string, view: FileView, download: boolean) {
      return serve(req, botId, pagePath(raw), view, download);
    },
    async shown(botId: string, items: readonly ChatItem[], group: FileGroup | null, from: number): Promise<ShownFiles> {
      const files = filesShown(items).filter(
        ({ path }) => botFilePath(path) === path && (!group || fileGroup(path) === group),
      );
      const page = files.slice(from, from + SHOWN_AT_ONCE);
      return {
        total: files.length,
        files: await Promise.all(
          page.map(async (file) => ({ ...file, missing: (await open(botId, file.path)) instanceof Response })),
        ),
      };
    },
    async link(botId: string, input: z.infer<typeof FileLinkRequest>) {
      const file = await open(botId, botFilePath(input.path));
      if (file instanceof Response) return file;
      if (input.view === "preview" && !file.info.preview) return notFound();
      const token = randomBytes(32).toString("base64url");
      const link: FileLink = { url: `/api/file-links/${token}/${encodeURIComponent(fileName(file.info.path))}` };
      links.set(token, { botId, path: file.info.path, view: input.view, expiresAt: Date.now() + LINK_LIFETIME_MS });
      setTimeout(() => links.delete(token), LINK_LIFETIME_MS).unref();
      return Response.json(link, { headers: FILE_HEADERS });
    },
    redeem(req: Request, token: string, raw: string, download: boolean) {
      const grant = links.get(token);
      const requested = pagePath(raw);
      if (!grant || !requested || grant.expiresAt <= Date.now()) return notFound();
      const { botId, path, view } = grant;
      if (view === "preview")
        return requested === fileName(path) ? serve(req, botId, path, "preview", download) : notFound();
      const folder = dirname(path);
      return serve(req, botId, join(folder, requested), "page", download, folder === "." ? undefined : folder);
    },
  };
}
