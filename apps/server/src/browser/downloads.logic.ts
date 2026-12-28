export function safeFileName(suggested: string) {
  const name = suggested
    .replace(/^.*[\\/]/, "")
    .replace(/[\p{Cc}:*?"<>|]+/gu, " ")
    .replace(/^[.\s]+/, "")
    .trim();
  if (name.length <= 180) return name || "download";
  const extension = /\.[^.\s]{1,12}$/.exec(name)?.[0] ?? "";
  return name.slice(0, 180 - extension.length) + extension;
}

export function numbered(name: string, copy: number) {
  if (copy < 2) return name;
  const extension = /\.[^.]+$/.exec(name)?.[0] ?? "";
  return `${name.slice(0, name.length - extension.length)} (${copy})${extension}`;
}

export function originOf(url: string, page: string) {
  for (const address of [url, page]) {
    const origin = URL.parse(address)?.origin;
    if (origin && /^https?:/.test(origin)) return origin;
  }
  return null;
}
