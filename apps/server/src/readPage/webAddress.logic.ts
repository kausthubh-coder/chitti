import { holdsKey, PRIVATE_FIELD } from "../memory/secrets.logic.ts";
import { PageProblem } from "./pageProblem.logic.ts";

export const MAX_ADDRESS = 1_000;

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export function webAddress(text: string): URL {
  const url = URL.parse(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`);
  if (!url) throw new PageProblem("That isn't a web address. Give the full one, starting with https://.", "refused");
  url.hash = "";
  return url;
}

export function checkAddress(url: URL) {
  if (url.protocol !== "http:" && url.protocol !== "https:")
    throw new PageProblem("read_page only opens http and https addresses.", "refused");
  if (url.port) throw new PageProblem("read_page only opens the usual web ports, 80 and 443.", "refused");
  if (url.username || url.password)
    throw new PageProblem("read_page doesn't open an address with a username or password in it.", "refused");
}

export function holdsPrivateText(url: URL): boolean {
  return (
    Boolean(url.username || url.password) ||
    holdsKey(url.href) ||
    holdsKey(decoded(url.href)) ||
    [...url.searchParams].some(([name, value]) => value !== "" && PRIVATE_FIELD.test(name))
  );
}

export function addressToLog(url: URL): string | undefined {
  if (!holdsPrivateText(url)) return url.href.slice(0, MAX_ADDRESS);
  return holdsKey(url.hostname) || !url.hostname ? undefined : `${url.protocol}//${url.host}`;
}
