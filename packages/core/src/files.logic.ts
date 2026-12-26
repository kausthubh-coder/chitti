import { cardUrls } from "./dynamicCard.logic";
import { pageOf } from "./markdown.logic";
import type { ChatItem, FileGroup, ShownFile } from "./protocol";
import { otherFiles } from "./voiceNote.logic";

export type FileKind =
  | "page"
  | "image"
  | "video"
  | "audio"
  | "pdf"
  | "slides"
  | "doc"
  | "sheet"
  | "text"
  | "font"
  | "archive";

export type FileType = { kind: FileKind; mime: string; label: string; convert?: true };

const OFFICE = "application/vnd.openxmlformats-officedocument";
const PLAIN = "text/plain; charset=utf-8";

const CODE: Record<string, string> = {
  py: "Python",
  ipynb: "Notebook",
  ts: "TypeScript",
  tsx: "TypeScript",
  mts: "TypeScript",
  jsx: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  java: "Java",
  kt: "Kotlin",
  swift: "Swift",
  c: "C",
  h: "C header",
  cpp: "C++",
  cc: "C++",
  hpp: "C++ header",
  cs: "C#",
  go: "Go",
  rs: "Rust",
  rb: "Ruby",
  php: "PHP",
  lua: "Lua",
  r: "R",
  scala: "Scala",
  dart: "Dart",
  vue: "Vue",
  svelte: "Svelte",
  sh: "Shell script",
  bash: "Shell script",
  zsh: "Shell script",
  ps1: "PowerShell",
  bat: "Batch file",
  sql: "SQL",
  graphql: "GraphQL",
  proto: "Protobuf",
  xml: "XML",
  toml: "TOML",
  ini: "Settings",
  cfg: "Settings",
  conf: "Settings",
  gradle: "Gradle",
  tla: "TLA+",
  mmd: "Mermaid",
  dot: "Graphviz",
  tex: "LaTeX",
  bib: "BibTeX",
  diff: "Diff",
  patch: "Patch",
  jsonl: "JSON lines",
  ndjson: "JSON lines",
  srt: "Subtitles",
  vtt: "Subtitles",
  scss: "SCSS",
  less: "Less",
};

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
  bmp: { kind: "image", mime: "image/bmp", label: "BMP image" },
  ico: { kind: "image", mime: "image/x-icon", label: "Icon" },
  heic: { kind: "image", mime: "image/heic", label: "HEIC photo", convert: true },
  heif: { kind: "image", mime: "image/heif", label: "HEIF photo", convert: true },
  tif: { kind: "image", mime: "image/tiff", label: "TIFF image", convert: true },
  tiff: { kind: "image", mime: "image/tiff", label: "TIFF image", convert: true },
  psd: { kind: "image", mime: "image/vnd.adobe.photoshop", label: "Photoshop", convert: true },
  mp4: { kind: "video", mime: "video/mp4", label: "Video" },
  m4v: { kind: "video", mime: "video/mp4", label: "Video" },
  mov: { kind: "video", mime: "video/quicktime", label: "Video" },
  webm: { kind: "video", mime: "video/webm", label: "Video" },
  mkv: { kind: "video", mime: "video/x-matroska", label: "Video" },
  mp3: { kind: "audio", mime: "audio/mpeg", label: "Audio" },
  m4a: { kind: "audio", mime: "audio/mp4", label: "Audio" },
  aac: { kind: "audio", mime: "audio/aac", label: "Audio" },
  wav: { kind: "audio", mime: "audio/wav", label: "Audio" },
  ogg: { kind: "audio", mime: "audio/ogg", label: "Audio" },
  oga: { kind: "audio", mime: "audio/ogg", label: "Audio" },
  opus: { kind: "audio", mime: "audio/ogg", label: "Audio" },
  weba: { kind: "audio", mime: "audio/webm", label: "Audio" },
  flac: { kind: "audio", mime: "audio/flac", label: "Audio" },
  pdf: { kind: "pdf", mime: "application/pdf", label: "PDF" },
  pptx: { kind: "slides", mime: `${OFFICE}.presentationml.presentation`, label: "PowerPoint" },
  ppt: { kind: "slides", mime: "application/vnd.ms-powerpoint", label: "PowerPoint" },
  key: { kind: "slides", mime: "application/vnd.apple.keynote", label: "Keynote" },
  docx: { kind: "doc", mime: `${OFFICE}.wordprocessingml.document`, label: "Word" },
  doc: { kind: "doc", mime: "application/msword", label: "Word" },
  pages: { kind: "doc", mime: "application/vnd.apple.pages", label: "Pages" },
  rtf: { kind: "doc", mime: "application/rtf", label: "Rich text" },
  odt: { kind: "doc", mime: "application/vnd.oasis.opendocument.text", label: "OpenDocument" },
  xlsx: { kind: "sheet", mime: `${OFFICE}.spreadsheetml.sheet`, label: "Excel" },
  xls: { kind: "sheet", mime: "application/vnd.ms-excel", label: "Excel" },
  numbers: { kind: "sheet", mime: "application/vnd.apple.numbers", label: "Numbers" },
  csv: { kind: "sheet", mime: "text/csv; charset=utf-8", label: "CSV" },
  tsv: { kind: "sheet", mime: "text/tab-separated-values; charset=utf-8", label: "TSV" },
  md: { kind: "text", mime: PLAIN, label: "Markdown" },
  txt: { kind: "text", mime: PLAIN, label: "Text" },
  log: { kind: "text", mime: PLAIN, label: "Log" },
  json: { kind: "text", mime: "application/json; charset=utf-8", label: "JSON" },
  yaml: { kind: "text", mime: PLAIN, label: "YAML" },
  yml: { kind: "text", mime: PLAIN, label: "YAML" },
  css: { kind: "text", mime: "text/css; charset=utf-8", label: "CSS" },
  js: { kind: "text", mime: "text/javascript; charset=utf-8", label: "JavaScript" },
  ...Object.fromEntries(
    Object.entries(CODE).map(([ext, label]): [string, FileType] => [ext, { kind: "text", mime: PLAIN, label }]),
  ),
  ttf: { kind: "font", mime: "font/ttf", label: "Font" },
  otf: { kind: "font", mime: "font/otf", label: "Font" },
  woff: { kind: "font", mime: "font/woff", label: "Font" },
  woff2: { kind: "font", mime: "font/woff2", label: "Font" },
  zip: { kind: "archive", mime: "application/zip", label: "ZIP archive" },
  tar: { kind: "archive", mime: "application/x-tar", label: "Tar archive" },
  tgz: { kind: "archive", mime: "application/gzip", label: "Tar archive" },
  gz: { kind: "archive", mime: "application/gzip", label: "Gzip archive" },
  bz2: { kind: "archive", mime: "application/x-bzip2", label: "Bzip2 archive" },
  xz: { kind: "archive", mime: "application/x-xz", label: "XZ archive" },
  "7z": { kind: "archive", mime: "application/x-7z-compressed", label: "7-Zip archive" },
  rar: { kind: "archive", mime: "application/vnd.rar", label: "RAR archive" },
};

export function fileType(path: string): FileType | null {
  const name = fileName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? (TYPES[name.slice(dot + 1).toLowerCase()] ?? null) : null;
}

export function fileGroup(path: string): FileGroup | null {
  switch (fileType(path)?.kind) {
    case "page":
      return "page";
    case "image":
      return "image";
    case "pdf":
    case "slides":
    case "doc":
    case "sheet":
    case "text":
      return "document";
    default:
      return null;
  }
}

export function fileName(path: string): string {
  return path.split("/").pop() ?? path;
}

export function previewable({ kind, convert }: FileType): boolean {
  return (
    convert === true || kind === "slides" || kind === "doc" || kind === "sheet" || kind === "font" || kind === "archive"
  );
}

export function thumbnailed(type: FileType): boolean {
  return type.kind === "video" || type.kind === "pdf" || (type.kind !== "archive" && previewable(type));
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

export function pictureUrl(botId: string, path: string): string {
  const type = fileType(path);
  return type?.kind === "image" && !type.convert ? fileUrl(botId, path) : thumbUrl(botId, path);
}

export function fileInfoUrl(botId: string, path: string): string {
  return `/api/bots/${botId}/file-info/${encodePath(path)}`;
}

const LINK = /\[[^\]]+\]\((page:[^)\s]+)\)/g;

const knownFiles = (urls: readonly string[]): string[] =>
  urls.map(pageOf).filter((path): path is string => path !== null && fileType(path) !== null);

const linkedIn = (text: string): string[] => knownFiles([...text.matchAll(LINK)].map((m) => m[1]!));

export function filesIn(text: string): string[] {
  return [...new Set(linkedIn(text).filter((path) => fileType(path)?.kind !== "page"))];
}

function shownIn(item: ChatItem): string[] {
  if (item.kind === "user") return otherFiles(item.attachments, item.voiceNote).map(({ path }) => path);
  if (item.kind === "bot") return linkedIn(item.text);
  if (item.kind !== "card") return [];
  const { card } = item;
  if (card.type === "question") return linkedIn(card.body ?? "");
  if (card.type !== "dynamic") return [];
  const texts = card.blocks.flatMap((block) => (block.type === "text" ? linkedIn(block.text) : []));
  return [...texts, ...knownFiles(cardUrls(card))];
}

export function filesShown(items: readonly ChatItem[]): Omit<ShownFile, "missing">[] {
  const shown = new Map<string, Omit<ShownFile, "missing">>();
  for (const item of [...items].reverse())
    for (const path of shownIn(item)) {
      const mine = item.kind === "user";
      const newest = shown.get(path);
      if (newest) newest.mine = mine;
      else shown.set(path, { path, itemId: item.id, at: item.at, mine });
    }
  return [...shown.values()];
}

export function shownFilesUrl(botId: string, group: FileGroup | null, from: number): string {
  return `/api/bots/${botId}/files?from=${from}${group ? `&kind=${group}` : ""}`;
}
