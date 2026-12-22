import { botName } from "./bots.logic.ts";
import type { AppState, Bot, ConnectionsView, LoginAccess, OnePasswordStatus, VaultLogin } from "./protocol.ts";
import { loginAccessFor } from "./rules.logic.ts";

export const SERVICE_ACCOUNT_SETUP = {
  url: "https://start.1password.com/developer-tools/infrastructure-secrets/serviceaccount/",
  steps: [
    "Create a service account in 1Password and pick the vaults your bots can use. Your Personal vault can't be picked.",
    "Give it Read items. Add Write items if Chitti should save new logins.",
    "Paste its token here.",
  ],
  change: "1Password fixes the vaults when you create the token. To change them, connect a new one.",
  disconnect: "Chitti forgets the token. You need it, or a new one, to connect again.",
};

export const LOGIN_CHOICES: { value: LoginAccess; label: string }[] = [
  { value: "allow", label: "Does it" },
  { value: "ask", label: "Asks you" },
  { value: "never", label: "Never" },
];

export function savedLine({ logins, cards }: { logins: number; cards: number }): string {
  const count = (total: number, thing: string) => `${total} ${thing}${total === 1 ? "" : "s"}`;
  return cards ? `${count(logins, "login")} · ${count(cards, "card")}` : count(logins, "login");
}

export function onePasswordLine(status: OnePasswordStatus): string {
  if (status.state === "off") return "Not connected. You sign in yourself when a site asks";
  if (status.state === "failing") return status.problem ?? "Not working";
  const saved = {
    logins: status.vaults.reduce((total, vault) => total + vault.logins, 0),
    cards: status.vaults.reduce((total, vault) => total + vault.cards, 0),
  };
  const vaults = status.vaults.length === 1 ? `${status.vaults[0]!.name} vault` : `${status.vaults.length} vaults`;
  return `Connected · ${vaults} · ${savedLine(saved)}`;
}

export function botsAllowedLogin(state: Pick<AppState, "bots" | "loginAccess">, itemId: string): Bot[] {
  return Object.values(state.bots)
    .map((s) => s.bot)
    .filter((b) => loginAccessFor(state, b.id, itemId) === "allow");
}

export function matchesLogin(login: { host: string; title: string; account: string | null }, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || [login.host, login.title, login.account ?? ""].some((text) => text.toLowerCase().includes(q));
}

export function siteOff(state: Pick<AppState, "sitesOff">, site: string): boolean {
  return state.sitesOff[site] === true;
}

export function offSites(state: Pick<AppState, "sitesOff">): string[] {
  return Object.keys(state.sitesOff).sort();
}

const DAY = 86_400_000;

export function expiryLine(expiresAt: number | null, now: number): string {
  if (expiresAt === null) return "until its Chrome closes";
  const days = Math.floor((expiresAt - now) / DAY);
  if (days < 1) return "less than a day left";
  return days === 1 ? "1 day left" : `${days} days left`;
}

export type SignInsView = {
  sessions: { site: string; bots: { botId: string; expiresAt: number | null }[] }[];
  passkeys: { site: string; rpId: string; credentialId: string }[];
};

export type Site = { key: string; host: string; site: string; login: VaultLogin | null };

export function sitesOf(view: ConnectionsView | null, signIns: SignInsView | null, off: string[]): Site[] {
  const logins = view?.logins ?? [];
  const known = new Set(logins.map(({ site }) => site));
  const seen = [...(signIns?.sessions ?? []), ...(signIns?.passkeys ?? [])].map(({ site }) => site);
  const others = [...new Set([...seen, ...off])].filter((site) => !known.has(site)).sort();
  return [
    ...logins.map((login) => ({ key: login.id, host: login.host, site: login.site, login })),
    ...others.map((site) => ({ key: `site:${site}`, host: site, site, login: null })),
  ];
}
