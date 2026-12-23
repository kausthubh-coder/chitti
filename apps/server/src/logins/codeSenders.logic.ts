import { careerSiteName, isJobHost, mailedFrom } from "@chitti/core/jobSites.logic";
import { parse } from "tldts";
import type { CodePage } from "./codePage.logic.ts";
import { siteOf } from "./hosts.logic.ts";

export type Letter = {
  sender: string;
  subject: string;
  text: string;
  checked: "pass" | "fail" | "no_dmarc" | "no_check";
};
export type Tie = "own" | "own_named" | "employer" | "names_page" | "other_employer" | "unexpected" | "not_real";

export type Refusal =
  | "no_sender"
  | "not_own_tab"
  | "gmail_no_check"
  | "gmail_no_dmarc"
  | "private_service"
  | "names_a_service"
  | "names_another_site"
  | "not_this_employer"
  | "doesnt_name_page";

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

const CAREER_WORDS = new Set(
  "career careers job jobs student students campus university early talent intern interns internship internships graduate graduates grad grads professional professionals experienced external internal hiring recruiting recruitment candidate candidates site portal public global us usa uk emea apac americas europe inc llc ltd plc corp".split(
    " ",
  ),
);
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

function careerSiteIs(page: CodePage, name: string): boolean {
  if (!page.loadedAt || URL.parse(page.loadedAt)?.hostname !== page.host) return false;
  const words = careerSiteName(page.loadedAt)?.match(/\d+|[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g) ?? [];
  const ofCareers = words.map((word) => /^\d+$/.test(word) || CAREER_WORDS.has(word.toLowerCase()));
  return words.some(
    (_, last) =>
      !CAREER_WORDS.has(words[0]!.toLowerCase()) &&
      squashed(words.slice(0, last + 1).join("")) === name &&
      ofCareers.slice(last + 1).every(Boolean),
  );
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

function refusalsOf(letter: Letter, site: string, page: CodePage): Refusal[] {
  const words = `${letter.subject}\n${letter.text}`;
  const shared = servesManyEmployers(page.host);
  const label = labelOf(site);
  const allowed = shared ? [...ownSites(page.host), site] : ownSites(page.host);
  const itsEmployer = label.length >= 4 && (titleNames(page.title, label) || careerSiteIs(page, label));
  const namesPage = (words.toLowerCase().match(HOST) ?? []).some((host) => siteOf(host) === siteOf(page.host));
  const refusals: Partial<Record<Refusal, boolean>> = {
    not_own_tab: !page.ownTab,
    gmail_no_check: letter.checked === "no_check",
    gmail_no_dmarc: letter.checked === "no_dmarc",
    private_service: isPrivateService(site),
    names_a_service: NAMED_SERVICE.test(words),
    names_another_site: sitesNamed(letter).some((host) => !allowed.includes(siteOf(host))),
    not_this_employer: shared && !itsEmployer,
    doesnt_name_page: !shared && !namesPage,
  };
  return (Object.keys(refusals) as Refusal[]).filter((refusal) => refusals[refusal]);
}

export function tieOf(letter: Letter, page: CodePage): { tie: Tie; refusals: Refusal[] } {
  const only = (tie: Tie) => ({ tie, refusals: [] });
  const domain = domainOf(letter.sender);
  if (!domain) return { tie: "unexpected", refusals: ["no_sender"] };
  if (letter.checked === "fail") return only("not_real");
  const site = siteOf(domain);
  if (ownSites(page.host).includes(site)) {
    const said = servesManyEmployers(page.host) ? employerSaid(letter) : null;
    if (!said) return only("own");
    return only(forThisEmployer(said, letter, page) ? "own_named" : "other_employer");
  }
  const refusals = refusalsOf(letter, site, page);
  if (refusals.length) return { tie: "unexpected", refusals };
  return only(servesManyEmployers(page.host) ? "employer" : "names_page");
}
