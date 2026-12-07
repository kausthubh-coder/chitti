import type { AccountHealth, ConnectionAccount, ConnectionApp } from "./protocol.ts";

export type AccountRow = { app: ConnectionApp; account: ConnectionAccount };

const HEALTH_ORDER: Record<AccountHealth, number> = { signin: 0, failing: 1, working: 2 };

export function accountRows(apps: ConnectionApp[]): AccountRow[] {
  return apps
    .flatMap((app) => app.accounts.map((account) => ({ app, account })))
    .sort(
      (a, b) =>
        HEALTH_ORDER[a.account.health] - HEALTH_ORDER[b.account.health] ||
        a.app.name.localeCompare(b.app.name) ||
        a.account.name.localeCompare(b.account.name),
    );
}

export function needsYou(apps: ConnectionApp[]): AccountRow[] {
  return accountRows(apps).filter((row) => row.account.health !== "working");
}

export function addable(apps: ConnectionApp[]): ConnectionApp[] {
  return [...apps].sort((a, b) => Number(b.featured) - Number(a.featured) || a.name.localeCompare(b.name));
}

export function accountTitle({ app, account }: AccountRow): string {
  return app.accounts.length > 1 || account.name !== "main" ? `${app.name} · ${account.name}` : app.name;
}

export const HEALTH_LABEL: Record<AccountHealth, string> = {
  working: "Working",
  signin: "Needs sign-in",
  failing: "Failing",
};

export function looksLikeServerUrl(text: string): boolean {
  return /^https:\/\/[^\s/]+\.[^\s/]+/i.test(text.trim());
}

export function agoLine(at: number | null, now: number) {
  if (!at) return "not checked yet";
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return "checked just now";
  if (minutes < 60) return `checked ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `checked ${hours} h ago`;
  return `checked ${new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`;
}
