export function hostOf(urlOrName: string): string | null {
  const text = urlOrName.trim();
  if (!text) return null;
  try {
    return new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

const SECOND_LEVEL = new Set(["co.uk", "com.au", "co.in", "co.jp"]);

export function siteOf(host: string): string {
  const parts = host.split(".");
  const tail = parts.slice(-2).join(".");
  return SECOND_LEVEL.has(tail) ? parts.slice(-3).join(".") : tail;
}

export function matchesHost(itemHost: string, pageHost: string) {
  return siteOf(itemHost) === siteOf(pageHost.replace(/^www\./, "").toLowerCase());
}
