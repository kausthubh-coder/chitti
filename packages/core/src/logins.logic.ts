import { botName } from "./bots.logic.ts";
import type { AppState, Bot, OnePasswordStatus } from "./protocol.ts";
import { loginRuleFor } from "./rules.logic.ts";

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

export function botsAllowedLogin(state: Pick<AppState, "bots" | "rules">, itemId: string): Bot[] {
  return Object.values(state.bots)
    .map((s) => s.bot)
    .filter((b) => loginRuleFor(state, b.id, itemId) === "allow");
}

export function loginAccessLine(bots: Pick<Bot, "id" | "name">[]): string {
  const names = bots.map(botName);
  if (!names.length) return "Bots ask you first";
  if (names.length === 1) return `${names[0]} can use it`;
  if (names.length <= 3) return `${names.slice(0, -1).join(", ")} and ${names.at(-1)} can use it`;
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more can use it`;
}

export function matchesLogin(login: { host: string; title: string; account: string | null }, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || [login.host, login.title, login.account ?? ""].some((text) => text.toLowerCase().includes(q));
}

export function siteApp(site: string) {
  return `site:${site}`;
}

export function siteOff(state: Pick<AppState, "rules">, site: string): boolean {
  return state.rules[`${siteApp(site)}:read`] === "never";
}

export function offSites(state: Pick<AppState, "rules">): string[] {
  return Object.entries(state.rules)
    .filter(([key, action]) => key.startsWith("site:") && key.endsWith(":read") && action === "never")
    .map(([key]) => key.slice("site:".length, -":read".length))
    .sort();
}

const DAY = 86_400_000;

export function expiryLine(expiresAt: number | null, now: number): string {
  if (expiresAt === null) return "until its Chrome closes";
  const days = Math.floor((expiresAt - now) / DAY);
  if (days < 1) return "less than a day left";
  return days === 1 ? "1 day left" : `${days} days left`;
}
