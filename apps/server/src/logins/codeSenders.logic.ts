import { isJobHost, mailedFrom } from "@chitti/core/jobSites.logic";
import { parse } from "tldts";
import type { CodePage } from "./codePage.logic.ts";
import { siteOf } from "./hosts.logic.ts";

export type Letter = { sender: string; subject: string; text: string; checked: "pass" | "fail" | null };
export type Tie = "own" | "own_named" | "employer" | "names_page" | "other_employer" | "unexpected" | "not_real";

type Mailer = { hosts: RegExp; mailedFrom: readonly string[]; manyEmployers?: true };

const MAILERS: readonly Mailer[] = [
  {
    hosts: /^(?:[\w-]+\.)*greenhouse\.io$/,
    mailedFrom: ["greenhouse-mail.io", "greenhouse-jobs.com"],
    manyEmployers: true,
  },
  { hosts: /^(?:[\w-]+\.)*(?:atoz\.amazon|amazon\.jobs)$/, mailedFrom: ["amazon.dev", "amazon.com"] },
  {
    hosts: /^(?:[\w-]+\.)*(?:lifeattiktok|joinbytedance)\.com$/,
    mailedFrom: ["tiktok.com", "tiktokusds.com", "bytedance.com"],
  },
];

const PRIVATE_SERVICES =
  "google gmail googlemail youtube apple icloud microsoft outlook hotmail live office yahoo proton protonmail aol zoho 1password lastpass bitwarden dashlane okta auth0 duo duosecurity paypal stripe venmo cash wise revolut klarna affirm visa mastercard americanexpress discover chase jpmorgan bankofamerica wellsfargo citi citibank capitalone usbank pnc truist schwab fidelity vanguard robinhood coinbase binance kraken github gitlab facebook meta instagram whatsapp twitter linkedin amazon id login".split(
    " ",
  );
const NAMED_SERVICE =
  /\b(?:google|gmail|apple|icloud|microsoft|outlook|1password|lastpass|bitwarden|okta|paypal|venmo|visa|mastercard|american express|bank of america|chase bank|wells fargo|citibank|capital one|coinbase|github|facebook|instagram|whatsapp|linkedin)\b/i;
const HOST = /(?<![\w.-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]+(?![\w-])/gi;

const SLUG_END = /^(?:inc|llc|ltd|corp|careers|jobs)?\d{0,2}$/;
const JOB_NUMBER = /\b(?:job|requisition)\b[^\d\n]{0,15}(\d{4,})/gi;

const mailerOf = (host: string) => MAILERS.find(({ hosts }) => hosts.test(host));
export const servesManyEmployers = (host: string) => isJobHost(host) || mailerOf(host)?.manyEmployers === true;
const squashed = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const labelOf = (site: string) => squashed(site.split(".")[0] ?? "");

export const ownSites = (host: string) => [
  ...new Set([siteOf(host), ...mailedFrom(host), ...(mailerOf(host)?.mailedFrom ?? [])]),
];

export function domainOf(sender: string): string | null {
  const address = /<([^<>]*)>\s*$/.exec(sender)?.[1] ?? sender;
  return /^[^\s@,;<>"]+@([a-z0-9.-]+\.[a-z0-9-]+)$/i.exec(address.trim())?.[1]?.toLowerCase() ?? null;
}

const isPrivateService = (site: string) =>
  PRIVATE_SERVICES.includes(labelOf(site)) || /(?:^|\.)(?:gov|mil)(?:\.|$)|(?:bank|creditunion)\./.test(site);

type Said = { tenant: string } | { name: string };

function employerSaid({ sender, subject }: Letter): Said | null {
  const tenant = /(?:^|<)([\w-]+)\.fa\.[\w.-]*@[\w.-]*oracle(?:cloud)?\.com>?$/i.exec(sender.trim())?.[1];
  if (tenant) return { tenant: tenant.toLowerCase() };
  const name = squashed(/\bapplication to (.+?)\W*$/i.exec(subject)?.[1] ?? "");
  return name ? { name } : null;
}

const pathOf = (address: string) => {
  const url = URL.parse(address);
  return url ? decodeURIComponent(`${url.pathname}${url.search}`) : "";
};

function titleNames(title: string, name: string): boolean {
  const words = title.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.some((_, from) => words.some((_, to) => to >= from && words.slice(from, to + 1).join("") === name));
}

function forThisEmployer(said: Said, { subject, text }: Letter, { host, address, title }: CodePage): boolean {
  const path = pathOf(address).toLowerCase();
  const jobsHere: string[] = path.match(/\d+/g) ?? [];
  if ([...`${subject}\n${text}`.matchAll(JOB_NUMBER)].some(([, job]) => jobsHere.includes(job!))) return true;
  if ("tenant" in said) return host.startsWith(`${said.tenant}.`) || host.split(/[.-]/).includes(said.tenant);
  const inPath = (path.match(/[a-z0-9]+/g) ?? []).some(
    (part) => part.startsWith(said.name) && SLUG_END.test(part.slice(said.name.length)),
  );
  return inPath || titleNames(title, said.name);
}

function sitesNamed({ subject, text }: Letter): string[] {
  return (`${subject}\n${text}`.toLowerCase().match(HOST) ?? []).filter((host) => {
    const { domain, isIcann } = parse(host);
    return domain !== null && isIcann;
  });
}

export function tieOf(letter: Letter, page: CodePage): Tie {
  const domain = domainOf(letter.sender);
  if (!domain) return "unexpected";
  if (letter.checked === "fail") return "not_real";
  const site = siteOf(domain);
  if (ownSites(page.host).includes(site)) {
    const said = servesManyEmployers(page.host) ? employerSaid(letter) : null;
    if (!said) return "own";
    return forThisEmployer(said, letter, page) ? "own_named" : "other_employer";
  }
  const words = `${letter.subject}\n${letter.text}`;
  if (!page.ownTab || letter.checked !== "pass" || isPrivateService(site) || NAMED_SERVICE.test(words))
    return "unexpected";
  const own = ownSites(page.host);
  const namesOnly = (allowed: string[]) => sitesNamed(letter).every((host) => allowed.includes(siteOf(host)));
  if (servesManyEmployers(page.host)) {
    const label = labelOf(site);
    const itsEmployer = label.length >= 4 && titleNames(page.title, label);
    return itsEmployer && namesOnly([...own, site]) ? "employer" : "unexpected";
  }
  const namesPage = (words.toLowerCase().match(HOST) ?? []).some((host) => siteOf(host) === siteOf(page.host));
  return namesPage && namesOnly(own) ? "names_page" : "unexpected";
}
