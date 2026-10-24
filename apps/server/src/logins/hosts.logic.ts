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

export type LoginChoice = { id: string; title: string; category: string; hosts: string[] };

export function pickLogin<T extends LoginChoice>(
  items: readonly T[],
  pageHost: string,
  title: string | null,
): { item: T } | { error: string } {
  const logins = items.filter((i) => i.category === "LOGIN");
  const named = title ? logins.filter((i) => i.title.trim().toLowerCase() === title.trim().toLowerCase()) : logins;
  if (title && !named.length) return { error: `1Password has no login named "${title}"` };
  const matching = named.filter((i) => i.hosts.some((h) => matchesHost(h, pageHost)));
  if (!matching.length)
    return {
      error: title
        ? `the "${title}" login is saved for ${named[0]!.hosts.join(", ") || "no site"}, not ${pageHost}`
        : `1Password has no login for ${pageHost}`,
    };
  const titles = [...new Set(matching.map((i) => i.title))];
  if (titles.length > 1) return { error: `several logins match ${pageHost} (${titles.join(", ")}); pass item` };
  return { item: matching[0]! };
}
