type JobSystem = {
  hosts: RegExp;
  employer?: { query: readonly string[] } | { path: RegExp };
  mailedFrom: readonly string[];
};

const SUCCESSFACTORS = ["successfactors.com", "successfactors.eu", "sapsf.com", "sapsf.eu"];

const JOB_SYSTEMS: readonly JobSystem[] = [
  {
    hosts: /^(?!wd\d+\.|www\.)[\w-]+\.(?:wd\d+\.)?myworkdayjobs\.com$/,
    mailedFrom: ["myworkday.com", "myworkdayjobs.com", "workday.com"],
  },
  {
    hosts: /^wd\d+\.myworkdaysite\.com$/,
    employer: { path: /^(?:\/[a-z]{2}-[A-Z]{2})?\/recruiting\/([\w-]+)(?:\/|$)/ },
    mailedFrom: ["myworkday.com", "myworkdaysite.com", "workday.com"],
  },
  {
    hosts: /^(?:career|performancemanager)[\w-]*\.(?:successfactors|sapsf)\.(?:com|eu)$/,
    employer: { query: ["company", "career_company"] },
    mailedFrom: SUCCESSFACTORS,
  },
  { hosts: /^[\w-]+\.fa\.(?:[\w-]+\.)*oraclecloud\.com$/, mailedFrom: ["oraclecloud.com", "oracle.com"] },
  { hosts: /^(?!www\.)[\w-]+\.taleo\.net$/, mailedFrom: ["taleo.net", "oracle.com"] },
  { hosts: /^(?!www\.)[\w-]+\.icims\.com$/, mailedFrom: ["icims.com"] },
];

const systemOf = (host: string) => JOB_SYSTEMS.find(({ hosts }) => hosts.test(host));

function secureUrl(address: string) {
  const url = URL.parse(address);
  return url?.protocol === "https:" && !url.port && !url.username && !url.password ? url : null;
}

export function isJobSite(address: string): boolean {
  const url = secureUrl(address);
  return url !== null && systemOf(url.hostname) !== undefined;
}

export const isJobHost = (host: string) => systemOf(host) !== undefined;

export const sharedByEmployers = (host: string) => systemOf(host)?.employer !== undefined;

export function employerIn(address: string): string | null {
  const url = secureUrl(address);
  const employer = url && systemOf(url.hostname)?.employer;
  if (!employer) return null;
  const named =
    "path" in employer
      ? employer.path.exec(url.pathname)?.[1]
      : employer.query.map((name) => url.searchParams.get(name)).find(Boolean);
  return named && /^[\w.-]{1,80}$/.test(named) ? named.toLowerCase() : null;
}

export const mailedFrom = (host: string): readonly string[] => systemOf(host)?.mailedFrom ?? [];

export function addressOf(account: string): string {
  const [host = "", name] = account.split("/");
  const employer = systemOf(host)?.employer;
  if (!name || !employer) return `https://${host}`;
  return "path" in employer ? `https://${host}/recruiting/${name}` : `https://${host}/career?company=${name}`;
}
