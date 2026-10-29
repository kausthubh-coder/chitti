export type Reserved = { path: string; from: string };

const TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
  md: "text/plain; charset=utf-8",
  txt: "text/plain; charset=utf-8",
};

export const PAGE_POLICY =
  "sandbox allow-scripts allow-forms allow-popups allow-modals; default-src 'self' data: blob: https:; script-src 'self' 'unsafe-inline' 'unsafe-eval' https:; style-src 'self' 'unsafe-inline' https:; connect-src 'none'; form-action 'none'";

export function pagePath(raw: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const parts = decoded.split("/").filter(Boolean);
  if (!parts.length || parts.some((p) => p === ".." || p.startsWith("."))) return null;
  return parts.join("/");
}

export function pageType(path: string): string | null {
  return TYPES[path.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}

export function localDay(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function lockedUntil(path: string, reserved: readonly Reserved[], now: Date): string | null {
  const today = localDay(now);
  const hit = reserved.find((r) => path === r.path.replace(/\/$/, "") || path.startsWith(r.path.replace(/\/?$/, "/")));
  return hit && today < hit.from ? hit.from : null;
}

export function uploadPath(name: string, taken: (path: string) => boolean): string {
  const parts = name
    .split("/")
    .map((p) => p.replace(/[^\w.\- ]+/g, "_").slice(0, 120))
    .filter((p) => p && p !== "." && p !== ".." && !p.startsWith("."));
  if (parts.length > 1) return parts.join("/");
  const file = parts[0] || "file";
  const dot = file.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [file.slice(0, dot), file.slice(dot)] : [file, ""];
  for (let n = 1; ; n++) {
    const path = `files/${n === 1 ? file : `${stem}-${n}${ext}`}`;
    if (!taken(path)) return path;
  }
}

export function ancestors(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}
