import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { type FileKind, fileType } from "@chitti/core/files.logic";
import type { FileInfo } from "@chitti/core/protocol";

const QUICK_LOOK = "/usr/bin/qlmanage";
const FFMPEG = "/opt/homebrew/bin/ffmpeg";
const RENDER_MS = 20_000;
const THUMB_WIDTH = 640;
const pending = new Map<string, Promise<string | null>>();
const waiting: (() => void)[] = [];
let rendering = 0;

async function run(args: string[], timeout: number): Promise<boolean> {
  if (timeout <= 0) return false;
  try {
    const child = Bun.spawn(args, { stdout: "ignore", stderr: "ignore", timeout, killSignal: "SIGKILL" });
    return (await child.exited) === 0;
  } catch {
    return false;
  }
}

async function inlinePreview(bundle: string, kind: FileKind): Promise<string | null> {
  const html = await Bun.file(join(bundle, "Preview.html")).text();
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

async function render(source: string, kind: FileKind, view: "preview" | "thumb", target: string, folder: string) {
  if (rendering >= 2) await new Promise<void>((resolve) => waiting.push(resolve));
  else rendering++;
  let scratch: string | undefined;
  try {
    await mkdir(folder, { recursive: true });
    scratch = await mkdtemp(join(folder, ".render-"));
    const deadline = performance.now() + RENDER_MS;
    const name = basename(source);
    if (view === "preview") {
      if (!(await run([QUICK_LOOK, "-p", "-o", scratch, source], RENDER_MS))) return null;
      const html = await inlinePreview(join(scratch, `${name}.qlpreview`), kind);
      if (!html) return null;
      const output = join(scratch, "preview.html");
      await Bun.write(output, html);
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
  kind: FileKind,
  view: "preview" | "thumb",
): Promise<string | null> {
  const folder = join(home, "cache", view === "preview" ? "previews" : "thumbs");
  const key = createHash("sha256")
    .update(JSON.stringify([botId, path, modifiedAt, size]))
    .digest("hex");
  const target = join(folder, `${key}.${view === "preview" ? "html" : "png"}`);
  if (await Bun.file(target).exists()) return target;
  const underway = pending.get(target);
  if (underway) return underway;
  const result = render(source, kind, view, target, folder).finally(() => pending.delete(target));
  pending.set(target, result);
  return result;
}
