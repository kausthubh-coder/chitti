import { pageOf } from "./markdown.logic";

export type FileKind = "page" | "image" | "video" | "audio" | "pdf" | "slides" | "doc" | "sheet" | "text" | "archive";

type FileType = { kind: FileKind; mime: string; label: string };

const OFFICE = "application/vnd.openxmlformats-officedocument";

const TYPES: Record<string, FileType> = {
  html: { kind: "page", mime: "text/html; charset=utf-8", label: "Page" },
  htm: { kind: "page", mime: "text/html; charset=utf-8", label: "Page" },
  png: { kind: "image", mime: "image/png", label: "PNG image" },
  jpg: { kind: "image", mime: "image/jpeg", label: "JPEG image" },
  jpeg: { kind: "image", mime: "image/jpeg", label: "JPEG image" },
  gif: { kind: "image", mime: "image/gif", label: "GIF" },
  webp: { kind: "image", mime: "image/webp", label: "WebP image" },
  avif: { kind: "image", mime: "image/avif", label: "AVIF image" },
  svg: { kind: "image", mime: "image/svg+xml", label: "SVG image" },
  mp4: { kind: "video", mime: "video/mp4", label: "Video" },
  m4v: { kind: "video", mime: "video/mp4", label: "Video" },
  mov: { kind: "video", mime: "video/quicktime", label: "Video" },
  webm: { kind: "video", mime: "video/webm", label: "Video" },
  mp3: { kind: "audio", mime: "audio/mpeg", label: "Audio" },
  m4a: { kind: "audio", mime: "audio/mp4", label: "Audio" },
  aac: { kind: "audio", mime: "audio/aac", label: "Audio" },
  wav: { kind: "audio", mime: "audio/wav", label: "Audio" },
  ogg: { kind: "audio", mime: "audio/ogg", label: "Audio" },
  pdf: { kind: "pdf", mime: "application/pdf", label: "PDF" },
  pptx: { kind: "slides", mime: `${OFFICE}.presentationml.presentation`, label: "PowerPoint" },
  ppt: { kind: "slides", mime: "application/vnd.ms-powerpoint", label: "PowerPoint" },
  key: { kind: "slides", mime: "application/vnd.apple.keynote", label: "Keynote" },
  docx: { kind: "doc", mime: `${OFFICE}.wordprocessingml.document`, label: "Word" },
  doc: { kind: "doc", mime: "application/msword", label: "Word" },
  pages: { kind: "doc", mime: "application/vnd.apple.pages", label: "Pages" },
  rtf: { kind: "doc", mime: "application/rtf", label: "Rich text" },
  xlsx: { kind: "sheet", mime: `${OFFICE}.spreadsheetml.sheet`, label: "Excel" },
  xls: { kind: "sheet", mime: "application/vnd.ms-excel", label: "Excel" },
  numbers: { kind: "sheet", mime: "application/vnd.apple.numbers", label: "Numbers" },
  csv: { kind: "sheet", mime: "text/csv; charset=utf-8", label: "CSV" },
  md: { kind: "text", mime: "text/plain; charset=utf-8", label: "Markdown" },
  txt: { kind: "text", mime: "text/plain; charset=utf-8", label: "Text" },
  log: { kind: "text", mime: "text/plain; charset=utf-8", label: "Log" },
  json: { kind: "text", mime: "application/json; charset=utf-8", label: "JSON" },
  yaml: { kind: "text", mime: "text/plain; charset=utf-8", label: "YAML" },
  yml: { kind: "text", mime: "text/plain; charset=utf-8", label: "YAML" },
  css: { kind: "text", mime: "text/css; charset=utf-8", label: "CSS" },
  js: { kind: "text", mime: "text/javascript; charset=utf-8", label: "JavaScript" },
  zip: { kind: "archive", mime: "application/zip", label: "ZIP archive" },
};

export function fileType(path: string): FileType | null {
  const name = fileName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? (TYPES[name.slice(dot + 1).toLowerCase()] ?? null) : null;
}

export function fileName(path: string): string {
  return path.split("/").pop() ?? path;
}

export function previewable(kind: FileKind): boolean {
  return kind === "slides" || kind === "doc" || kind === "sheet";
}

export function thumbnailed(kind: FileKind): boolean {
  return kind === "video" || kind === "pdf" || previewable(kind);
}

export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit++;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

export const encodePath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export function fileUrl(botId: string, path: string, download = false): string {
  return `/api/bots/${botId}/page/${encodePath(path)}${download ? "?download=1" : ""}`;
}

export function previewUrl(botId: string, path: string): string {
  return `/api/bots/${botId}/preview/${encodePath(path)}`;
}

export function thumbUrl(botId: string, path: string): string {
  return `/api/bots/${botId}/thumb/${encodePath(path)}`;
}

export function fileInfoUrl(botId: string, path: string): string {
  return `/api/bots/${botId}/file-info/${encodePath(path)}`;
}

const LINK = /\[[^\]]+\]\((page:[^)\s]+)\)/g;

export function filesIn(text: string): string[] {
  const seen = new Set<string>();
  for (const m of text.matchAll(LINK)) {
    const path = pageOf(m[1]!);
    const type = path ? fileType(path) : null;
    if (path && type && type.kind !== "page") seen.add(path);
  }
  return [...seen];
}
