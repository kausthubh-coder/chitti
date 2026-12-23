import { employerIn, isJobHost, sharedByEmployers } from "@chitti/core/jobSites.logic";
import { getDomain, parse } from "tldts";

export function hostOf(urlOrName: string): string | null {
  const text = urlOrName.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(text) ? text : `https://${text}`);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
      ? url.hostname.toLowerCase()
      : null;
  } catch {
    return null;
  }
}

export function siteOf(host: string): string {
  return getDomain(host, { allowPrivateDomains: true }) ?? host;
}

export function signInHost(site: string): string | null {
  const host = hostOf(site);
  if (!host) return null;
  const parsed = parse(host, { allowPrivateDomains: true });
  return parsed.domain || parsed.isIp || host === "localhost" || host.endsWith(".localhost") ? host : null;
}

export function exactHost(a: string, b: string) {
  const host = signInHost(a);
  return host !== null && host === signInHost(b);
}

export function matchesHost(itemHost: string, pageHost: string) {
  if (isJobHost(itemHost) || isJobHost(pageHost)) return exactHost(itemHost, pageHost);
  return siteOf(itemHost) === siteOf(pageHost.replace(/^www\./, "").toLowerCase());
}

export function accountAt(addresses: readonly string[]): string | null {
  const host = hostOf(addresses[0] ?? "");
  if (!host || !sharedByEmployers(host)) return host;
  const employer = addresses
    .filter((address) => hostOf(address) === host)
    .map(employerIn)
    .find(Boolean);
  return employer ? `${host}/${employer}` : null;
}
