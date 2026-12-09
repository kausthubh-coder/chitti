import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { type FileKind, type FileType, fileName, fileType, formatBytes } from "@chitti/core/files.logic";
import type { FileInfo } from "@chitti/core/protocol";

const QUICK_LOOK = "/usr/bin/qlmanage";
const FFMPEG = "/opt/homebrew/bin/ffmpeg";
const TEXTUTIL = "/usr/bin/textutil";
const SIPS = "/usr/bin/sips";
const BSDTAR = "/usr/bin/bsdtar";
const PHOTO_SIZE = 2400;
const ARCHIVE_ROWS = 2000;
const RENDER_MS = 20_000;
const THUMB_WIDTH = 640;
const pending = new Map<string, Promise<string | null>>();
const waiting: (() => void)[] = [];
let rendering = 0;

async function run(args: string[], timeout: number): Promise<boolean> {
  if (timeout <= 0) return false;
  try {
    const child = Bun.spawn(args, {
      stdout: "ignore",
      stderr: "ignore",
      timeout: Math.floor(timeout),
      killSignal: "SIGKILL",
    });
    return (await child.exited) === 0;
  } catch {
    return false;
  }
}

async function capture(args: string[], timeout: number): Promise<string | null> {
  if (timeout <= 0) return null;
  try {
    const child = Bun.spawn(args, {
      stdout: "pipe",
      stderr: "ignore",
      timeout: Math.floor(timeout),
      killSignal: "SIGKILL",
    });
    const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    return code === 0 ? output : null;
  } catch {
    return null;
  }
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

const PLAIN_PAGE = `<meta name="viewport" content="width=device-width"><style>
:root { color-scheme: light; font: 15px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
body { margin: 0; padding: 20px; }
table { border-collapse: collapse; width: 100%; font-size: 13px; }
td { padding: 6px 8px; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); overflow-wrap: anywhere; }
td.size { text-align: right; white-space: nowrap; opacity: 0.6; }
p.note { opacity: 0.6; font-size: 13px; }
</style>`;

async function fontPreview(source: string): Promise<string> {
  const data = Buffer.from(await Bun.file(source).arrayBuffer()).toString("base64");
  const type = fileType(source)?.mime ?? "font/ttf";
  const sizes = [64, 40, 24, 16]
    .map((size) => `<p style="font-size:${size}px">The quick brown fox jumps over the lazy dog</p>`)
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8">${PLAIN_PAGE}<style>
@font-face { font-family: Sample; src: url(data:${type};base64,${data}); }
.sample { font-family: Sample; line-height: 1.2; }
.sample p { margin: 0 0 18px; overflow-wrap: anywhere; }
</style></head><body><div class="sample">
<p style="font-size:28px">ABCDEFGHIJKLMNOPQRSTUVWXYZ<br>abcdefghijklmnopqrstuvwxyz<br>0123456789 !?&amp;@#%()</p>
${sizes}</div><p class="note">${escapeHtml(fileName(source))}</p></body></html>`;
}

function archivePreview(source: string, listing: string): string {
  const rows: string[] = [];
  let files = 0;
  for (const line of listing.split("\n")) {
    const entry = /^(\S)\S*\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d+\s+\S+\s(.+)$/.exec(line);
    if (!entry) continue;
    const [, mode, size, name] = entry;
    if (mode === "d") continue;
    files++;
    if (rows.length < ARCHIVE_ROWS)
      rows.push(`<tr><td>${escapeHtml(name!)}</td><td class="size">${formatBytes(Number(size))}</td></tr>`);
  }
  const more = files > rows.length ? `<p class="note">And ${files - rows.length} more.</p>` : "";
  const count = `${files} ${files === 1 ? "file" : "files"} in ${escapeHtml(fileName(source))}`;
  return `<!doctype html><html><head><meta charset="utf-8">${PLAIN_PAGE}</head><body><p class="note">${count}</p><table>${rows.join("")}</table>${more}</body></html>`;
}

async function inlinePreview(bundle: string, kind: FileKind): Promise<string | null> {
  const html = await Bun.file(join(bundle, "Preview.html"))
    .text()
    .catch(() => "");
  if (!html.trim()) return null;
  const attachments = new Map<string, string>();
  for (const entry of await readdir(bundle, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.startsWith("Attachment")) continue;
    const file = Bun.file(join(bundle, entry.name));
    const mime = (fileType(entry.name)?.mime ?? file.type).split(";")[0];
    attachments.set(entry.name, `data:${mime};base64,${Buffer.from(await file.arrayBuffer()).toString("base64")}`);
  }
  const attachment = (name: string) => attachments.get(name.replace(/^\.\//, ""));
  const page = html.replace(/url\(\s*['"]?([^\s'"()]+)['"]?\s*\)/g, (match, name: string) => {
    const data = attachment(name);
    return data ? `url(${data})` : match;
  });
  const width = kind === "slides" ? html.match(/name="viewport"[^>]*content="width=(\d+)/i)?.[1] : undefined;
  const css = width
    ? `body { zoom: min(1, calc(100vw / ${width}px)); } div.slide, div.loading-slide { margin-left: auto !important; margin-right: auto !important; }`
    : kind === "doc"
      ? "body { zoom: min(1, calc(100vw / 640px)); } body > div:first-of-type { margin-left: auto !important; margin-right: auto !important; } img { max-width: 100%; height: auto; }"
      : "img { max-width: 100%; height: auto; }";
  const pageWidth = width ?? (kind === "doc" ? "640" : "device-width");
  const viewport = `<meta name="viewport" content="width=${pageWidth}">`;
  return new HTMLRewriter()
    .on('meta[name="viewport"]', {
      element(element) {
        element.remove();
      },
    })
    .on("head", {
      element(element) {
        element.append(`${viewport}<style>${css}</style>`, { html: true });
      },
    })
    .on("[src], [href], [poster]", {
      element(element) {
        for (const attr of ["src", "href", "poster"]) {
          const data = attachment(element.getAttribute(attr) ?? "");
          if (data) element.setAttribute(attr, data);
        }
      },
    })
    .transform(page);
}

async function officePreview(source: string, kind: FileKind, scratch: string, deadline: number) {
  if (await run([QUICK_LOOK, "-p", "-o", scratch, source], deadline - performance.now())) {
    const html = await inlinePreview(join(scratch, `${basename(source)}.qlpreview`), kind);
    if (html) return html;
  }
  if (kind !== "doc") return null;
  const converted = await capture([TEXTUTIL, "-convert", "html", "-stdout", source], deadline - performance.now());
  return converted?.trim() ? styleDoc(converted) : null;
}

function styleDoc(html: string) {
  const css =
    "body { zoom: min(1, calc(100vw / 640px)); max-width: 640px; margin: 24px auto !important; padding: 0 16px; } img { max-width: 100%; height: auto; }";
  return new HTMLRewriter()
    .on('meta[name="viewport"]', {
      element(element) {
        element.remove();
      },
    })
    .on("head", {
      element(element) {
        element.append(`<meta name="viewport" content="width=640"><style>${css}</style>`, { html: true });
      },
    })
    .transform(html);
}

async function makePreview(source: string, type: FileType, scratch: string, deadline: number) {
  if (type.convert) {
    const format = previewFormat(type, "preview");
    const output = join(scratch, `preview.${format}`);
    const dimensions = await capture(
      [SIPS, "-g", "pixelWidth", "-g", "pixelHeight", source],
      deadline - performance.now(),
    );
    const largest = Math.max(
      ...[...(dimensions ?? "").matchAll(/pixel(?:Width|Height): (\d+)/g)].map((m) => Number(m[1])),
    );
    const shrink = largest > PHOTO_SIZE ? ["-Z", String(PHOTO_SIZE)] : [];
    const encoding = format === "jpg" ? ["-s", "format", "jpeg", "-s", "formatOptions", "82"] : ["-s", "format", "png"];
    const args = [SIPS, ...encoding, ...shrink, source, "--out", output];
    return (await run(args, deadline - performance.now())) && (await Bun.file(output).exists()) ? output : null;
  }
  let html: string | null;
  if (type.kind === "font") html = await fontPreview(source);
  else if (type.kind === "archive") {
    const listing = await capture([BSDTAR, "-tvf", source], deadline - performance.now());
    html = listing === null ? null : archivePreview(source, listing);
  } else html = await officePreview(source, type.kind, scratch, deadline);
  if (!html) return null;
  const output = join(scratch, "preview.html");
  await Bun.write(output, html);
  return output;
}

export function previewFormat(type: FileType, view: "preview" | "thumb"): "html" | "png" | "jpg" {
  if (view === "thumb") return "png";
  if (!type.convert) return "html";
  return type.mime === "image/heic" || type.mime === "image/heif" ? "jpg" : "png";
}

async function render(source: string, type: FileType, view: "preview" | "thumb", target: string, folder: string) {
  if (rendering >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
  else rendering++;
  let scratch: string | undefined;
  try {
    await mkdir(folder, { recursive: true });
    scratch = await mkdtemp(join(folder, ".render-"));
    const deadline = performance.now() + RENDER_MS;
    const name = basename(source);
    const { kind } = type;
    if (view === "preview") {
      const output = await makePreview(source, type, scratch, deadline);
      if (!output) return null;
      await rename(output, target);
    } else {
      const output = join(scratch, `${name}.png`);
      const timeout = kind === "video" ? 15_000 : RENDER_MS;
      const madeThumb = await run([QUICK_LOOK, "-t", "-s", String(THUMB_WIDTH), "-o", scratch, source], timeout);
      if (!madeThumb || !(await Bun.file(output).exists())) {
        if (kind !== "video") return null;
        await rm(output, { force: true });
        const args = [FFMPEG, "-nostdin", "-i", source, "-frames:v", "1", "-vf", `scale=${THUMB_WIDTH}:-1`, output];
        if (!(await run(args, Math.floor(deadline - performance.now())))) return null;
      }
      await rename(output, target);
    }
    return target;
  } catch {
    return null;
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true }).catch(() => {});
    const next = waiting.shift();
    if (next) next();
    else rendering--;
  }
}

export async function filePreview(
  home: string,
  botId: string,
  source: string,
  { path, size, modifiedAt }: FileInfo,
  type: FileType,
  view: "preview" | "thumb",
): Promise<string | null> {
  const folder = join(home, "cache", view === "preview" ? "previews" : "thumbs");
  const key = createHash("sha256")
    .update(JSON.stringify([botId, path, modifiedAt, size]))
    .digest("hex");
  const target = join(folder, `${key}.${previewFormat(type, view)}`);
  if (await Bun.file(target).exists()) return target;
  const underway = pending.get(target);
  if (underway) return underway;
  const result = render(source, type, view, target, folder).finally(() => pending.delete(target));
  pending.set(target, result);
  return result;
}
