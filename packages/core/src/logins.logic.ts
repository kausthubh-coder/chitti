import { botName } from "./bots.logic.ts";
import type { AppState, Bot } from "./protocol.ts";
import { loginRuleFor } from "./rules.logic.ts";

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
