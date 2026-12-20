import { fileType, fileUrl, previewUrl } from "@chitti/core/files.logic";
import { type Inline, pageOf } from "@chitti/core/markdown.logic";

export type PageImage = { src: string; alt: string; caption?: string };

export function localImage(botId: string, page: URL, source: string, base = page): string | null {
  if (/^data:image\/(png|jpe?g|gif|webp|avif|bmp);base64,/i.test(source)) return source;
  const root = fileUrl(botId, "");
  const url = URL.parse(source, base);
  if (!url || url.origin !== page.origin || !url.pathname.startsWith(root)) return null;
  const path = pageOf(`page:${url.pathname.slice(root.length)}`);
  if (!path || path.includes("\\") || path.includes("\0")) return null;
  const type = fileType(path);
  if (type?.kind !== "image") return null;
  return type.convert ? previewUrl(botId, path) : fileUrl(botId, path);
}

export function markdownImage(botId: string, page: URL, line: Inline[]): PageImage | null {
  const [start, link] = line;
  if (line.length === 1 && start?.t === "link" && start.href.startsWith("page:")) {
    const path = pageOf(start.href);
    const src = path && localImage(botId, page, fileUrl(botId, path));
    return src ? { src, alt: start.v, caption: start.v } : null;
  }
  if (start?.t !== "text") return null;
  if (line.length === 2 && start.v === "!" && link?.t === "link") {
    const path = pageOf(link.href);
    const src = localImage(botId, page, path ? fileUrl(botId, path) : link.href);
    return src ? { src, alt: link.v } : null;
  }
  if (line.length !== 1) return null;
  const match = /^!\[([^\]]*)\]\(([^\s)]+)(?:\s+"([^"]*)")?\)$/.exec(start.v.trim());
  if (!match) return null;
  const path = pageOf(match[2]!);
  const src = localImage(botId, page, path ? fileUrl(botId, path) : match[2]!);
  return src ? { src, alt: match[1]!, caption: match[3]?.trim() } : null;
}
