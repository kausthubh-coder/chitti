import { isAbsolute, relative, sep } from "node:path";
import { shortPath } from "@chitti/core/screenAccess.logic";

export const PDF_HOST = "chitti-pdf.invalid";
export const MAX_HTML_BYTES = 5 * 1024 * 1024;
export const MAX_PDF_BYTES = 30 * 1024 * 1024;
export const MAX_SERVED_BYTES = 30 * 1024 * 1024;
export const RENDER_TIMEOUT_MS = 60_000;

export function insideFolder(path: string, folder: string): boolean {
  const inside = relative(folder, path);
  return inside === "" || (inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside));
}

export function rootHolding(path: string, roots: readonly string[]): string | null {
  return roots.filter((root) => insideFolder(path, root)).sort((a, b) => b.length - a.length)[0] ?? null;
}

export function servedSegments(path: string, root: string): string[] | null {
  if (!insideFolder(path, root)) return null;
  const segments = relative(root, path).split(sep);
  return segments.every((segment) => segment && !segment.startsWith(".")) ? segments : null;
}

export function requestedSegments(head: string): string[] | null {
  const line = head.slice(0, head.indexOf("\r\n"));
  const match = /^GET (\S+) HTTP\/1\.[01]$/.exec(line);
  if (!match) return null;
  let url: URL;
  try {
    url = new URL(match[1]!);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" || url.host !== PDF_HOST || url.username || url.password) return null;
  let segments: string[];
  try {
    segments = url.pathname.split("/").slice(1).map(decodeURIComponent);
  } catch {
    return null;
  }
  return segments.every((segment) => segment && !segment.startsWith(".") && !/[/\\\0]/.test(segment)) ? segments : null;
}

export function pageUrl(segments: readonly string[]): string {
  return `http://${PDF_HOST}/${segments.map(encodeURIComponent).join("/")}`;
}

export function pdfPageCount(pdf: Uint8Array): number {
  return new TextDecoder("latin1").decode(pdf).match(/\/Type\s*\/Page(?![A-Za-z])/g)?.length ?? 0;
}

export function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function savedText(path: string, pages: number, bytes: number): string {
  return `Saved ${shortPath(path)}: ${pages} ${pages === 1 ? "page" : "pages"}, ${sizeText(bytes)}.`;
}
